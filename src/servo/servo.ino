#include <Arduino.h>
#include <PubSubClient.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <WiFiUdp.h>
#include <math.h>
#include <stdlib.h>
#include <string.h>
#include "secrets.h"

// Target radar device ID published by main.ino
#define RADAR_DEVICE_ID "radar_1"

constexpr char TOPIC_EVENT[] = "monitorx/" RADAR_DEVICE_ID "/event";
constexpr char TOPIC_TELEMETRY[] = "monitorx/" RADAR_DEVICE_ID "/telemetry";
constexpr uint16_t LOCAL_TRACK_PORT = 4210;

// Set true if you also want remote MQTT telemetry fallback when on a different network.
// Local LAN UDP (port 4210) continuously tracks 24/7 even with 0 UI viewers and 0 MQTT cost.
constexpr bool FOLLOW_LIVE_TELEMETRY = false;

// Servo hardware configuration (verify this matches the GPIO pin your signal wire is plugged into)
constexpr int SERVO_PIN = 21;
constexpr int SERVO_LEDC_CHANNEL = 0;
constexpr int SERVO_LEDC_FREQ_HZ = 50;
constexpr int SERVO_LEDC_BITS = 14; // ESP32-S3 supports up to 14-bit LEDC
constexpr int SERVO_MIN_US = 500;
constexpr int SERVO_MAX_US = 2400;
constexpr int SERVO_MIN_DEG = 15;
constexpr int SERVO_MAX_DEG = 165;
constexpr int SERVO_CENTER_DEG = 90;
constexpr int SERVO_OFFSET_DEG = 0;     // Mechanical trim if camera isn't dead-center at 90 deg
constexpr bool INVERT_SERVO = false;    // Flip true if servo turns opposite to subject
constexpr int ANGLE_DEADBAND_DEG = 3;   // Ignore tiny angle fluctuations

// Smooth slew & power-saving detach (reduces jitter and peak current draw)
constexpr int SLEW_STEP_DEG = 2;
constexpr unsigned long SLEW_INTERVAL_MS = 18;
constexpr unsigned long DETACH_IDLE_MS = 800;
constexpr unsigned long RETURN_CENTER_AFTER_CLEAR_MS = 5000; // 0 disables auto-center

constexpr unsigned long WIFI_RETRY_MS = 15000;
constexpr unsigned long MQTT_RETRY_MS = 5000;

struct SubjectLocation {
    bool valid;
    char event[24];
    int targetCount;
    int xMm;
    int yMm;
    uint16_t distMm;
    float angleDeg;
    int speedCms;
    unsigned long receivedAtMs;
};

WiFiClientSecure tlsClient;
PubSubClient mqttClient(tlsClient);
WiFiUDP localUdp;
bool udpListening = false;

SubjectLocation latestLocation{};
bool servoAttached = false;
int currentServoDeg = SERVO_CENTER_DEG;
int targetServoDeg = SERVO_CENTER_DEG;
unsigned long lastSlewStepMs = 0;
unsigned long lastServoMoveMs = 0;
unsigned long clearedAtMs = 0;
bool returnToCenterPending = false;

unsigned long lastWifiAttempt = 0;
unsigned long lastMqttAttempt = 0;

static bool extractJsonNumber(const char *json, const char *key, double *outVal) {
    char pattern[48];
    snprintf(pattern, sizeof(pattern), "\"%s\":", key);
    const char *p = strstr(json, pattern);
    if (!p) {
        return false;
    }
    p += strlen(pattern);
    while (*p == ' ' || *p == '\t') {
        p++;
    }
    char *endPtr = nullptr;
    double val = strtod(p, &endPtr);
    if (endPtr == p) {
        return false;
    }
    *outVal = val;
    return true;
}

static bool extractJsonString(const char *json, const char *key, char *outBuf, size_t outSize) {
    char pattern[48];
    snprintf(pattern, sizeof(pattern), "\"%s\":\"", key);
    const char *p = strstr(json, pattern);
    if (!p) {
        return false;
    }
    p += strlen(pattern);
    const char *end = strchr(p, '"');
    if (!end) {
        return false;
    }
    size_t len = min<size_t>(static_cast<size_t>(end - p), outSize - 1);
    memcpy(outBuf, p, len);
    outBuf[len] = '\0';
    return true;
}

int radarAngleToServoDeg(float radarAngleDeg) {
    float mapped = INVERT_SERVO ? (90.0f + radarAngleDeg) : (90.0f - radarAngleDeg);
    mapped += static_cast<float>(SERVO_OFFSET_DEG);
    int clamped = constrain(static_cast<int>(lroundf(mapped)), SERVO_MIN_DEG, SERVO_MAX_DEG);
    return clamped;
}

void writeServoDeg(int deg) {
    deg = constrain(deg, 0, 180);
    int pulseUs = map(deg, 0, 180, SERVO_MIN_US, SERVO_MAX_US);
    uint32_t maxDuty = (1UL << SERVO_LEDC_BITS);
    uint32_t duty = static_cast<uint32_t>((static_cast<uint64_t>(pulseUs) * maxDuty) / 20000ULL);
    ledcWrite(SERVO_LEDC_CHANNEL, duty);
}

void attachServoIfNeeded() {
    if (!servoAttached) {
        double actualFreq = ledcSetup(SERVO_LEDC_CHANNEL, SERVO_LEDC_FREQ_HZ, SERVO_LEDC_BITS);
        ledcAttachPin(SERVO_PIN, SERVO_LEDC_CHANNEL);
        servoAttached = (actualFreq > 0.0);
        if (!servoAttached) {
            Serial.printf("[Servo] ERROR: ledcSetup failed on GPIO %d\n", SERVO_PIN);
        }
    }
}

void detachServo() {
    if (servoAttached) {
        ledcWrite(SERVO_LEDC_CHANNEL, 0);
        ledcDetachPin(SERVO_PIN);
        servoAttached = false;
    }
}

void commandServoAngle(int nextDeg, const char *reason) {
    nextDeg = constrain(nextDeg, SERVO_MIN_DEG, SERVO_MAX_DEG);
    if (abs(nextDeg - targetServoDeg) < ANGLE_DEADBAND_DEG && abs(nextDeg - currentServoDeg) < ANGLE_DEADBAND_DEG) {
        return;
    }
    targetServoDeg = nextDeg;
    attachServoIfNeeded();
    lastServoMoveMs = millis();
    Serial.printf("[Servo] Moving %d -> %d deg (%s)\n", currentServoDeg, targetServoDeg, reason);
}

void updateServoMotion(unsigned long now) {
    if (returnToCenterPending && RETURN_CENTER_AFTER_CLEAR_MS > 0 &&
        (now - clearedAtMs >= RETURN_CENTER_AFTER_CLEAR_MS)) {
        returnToCenterPending = false;
        commandServoAngle(SERVO_CENTER_DEG, "room cleared timeout");
    }

    if (currentServoDeg != targetServoDeg && (now - lastSlewStepMs >= SLEW_INTERVAL_MS)) {
        lastSlewStepMs = now;
        attachServoIfNeeded();
        if (currentServoDeg < targetServoDeg) {
            currentServoDeg = min(currentServoDeg + SLEW_STEP_DEG, targetServoDeg);
        } else {
            currentServoDeg = max(currentServoDeg - SLEW_STEP_DEG, targetServoDeg);
        }
        writeServoDeg(currentServoDeg);
        lastServoMoveMs = now;

        if (currentServoDeg == targetServoDeg) {
            Serial.printf("[Servo] Reached target angle: %d deg\n", currentServoDeg);
        }
    }

    if (servoAttached && currentServoDeg == targetServoDeg && (now - lastServoMoveMs >= DETACH_IDLE_MS)) {
        detachServo();
    }
}

void handleLocationJson(const char *msg, const char *source, bool checkTelemetryCount) {
    char eventName[24] = "telemetry";
    extractJsonString(msg, "event", eventName, sizeof(eventName));

    if (strcmp(eventName, "cleared") == 0) {
        if (latestLocation.valid) {
            Serial.printf("[Location:%s] Room cleared -> center timer armed\n", source);
        }
        latestLocation.valid = false;
        clearedAtMs = millis();
        returnToCenterPending = (RETURN_CENTER_AFTER_CLEAR_MS > 0);
        return;
    }

    double xVal = 0.0, yVal = 0.0, distVal = 0.0, angleVal = 0.0, countVal = 0.0, speedVal = 0.0;
    bool hasX = extractJsonNumber(msg, "x_mm", &xVal);
    bool hasY = extractJsonNumber(msg, "y_mm", &yVal);
    bool hasCount = extractJsonNumber(msg, "target_count", &countVal);

    if (checkTelemetryCount && (!hasCount || countVal <= 0)) {
        return;
    }
    if (!hasX || !hasY || yVal <= 0) {
        return;
    }

    bool hasAngle = extractJsonNumber(msg, "angle_deg", &angleVal);
    if (!hasAngle) {
        angleVal = atan2f(static_cast<float>(xVal), static_cast<float>(yVal)) * (180.0f / PI);
    }
    bool hasDist = extractJsonNumber(msg, "distance_mm", &distVal);
    if (!hasDist) {
        distVal = hypotf(static_cast<float>(xVal), static_cast<float>(yVal));
    }
    extractJsonNumber(msg, "speed_cms", &speedVal);

    latestLocation.valid = true;
    strncpy(latestLocation.event, eventName, sizeof(latestLocation.event) - 1);
    latestLocation.event[sizeof(latestLocation.event) - 1] = '\0';
    latestLocation.targetCount = hasCount ? static_cast<int>(countVal) : 1;
    latestLocation.xMm = static_cast<int>(lround(xVal));
    latestLocation.yMm = static_cast<int>(lround(yVal));
    latestLocation.distMm = static_cast<uint16_t>(lround(distVal));
    latestLocation.angleDeg = static_cast<float>(angleVal);
    latestLocation.speedCms = static_cast<int>(lround(speedVal));
    latestLocation.receivedAtMs = millis();
    returnToCenterPending = false;

    int nextServoDeg = radarAngleToServoDeg(latestLocation.angleDeg);
    Serial.printf(
        "[Location:%s] event=%s count=%d | X=%d mm Y=%d mm Dist=%u mm Angle=%.1f deg Speed=%d cm/s -> Servo=%d deg\n",
        source,
        latestLocation.event,
        latestLocation.targetCount,
        latestLocation.xMm,
        latestLocation.yMm,
        latestLocation.distMm,
        latestLocation.angleDeg,
        latestLocation.speedCms,
        nextServoDeg
    );

    commandServoAngle(nextServoDeg, latestLocation.event);
}

void onMqttMessage(char *topic, byte *payload, unsigned int length) {
    char msg[1280];
    size_t copyLen = min<size_t>(length, sizeof(msg) - 1);
    memcpy(msg, payload, copyLen);
    msg[copyLen] = '\0';

    bool isEventTopic = (strcmp(topic, TOPIC_EVENT) == 0);
    bool isTelemetryTopic = (strcmp(topic, TOPIC_TELEMETRY) == 0);
    if (!isEventTopic && !(FOLLOW_LIVE_TELEMETRY && isTelemetryTopic)) {
        return;
    }

    handleLocationJson(msg, "mqtt", isTelemetryTopic);
}

void readLocalUdp() {
    if (!udpListening) {
        return;
    }
    int packetSize = localUdp.parsePacket();
    while (packetSize > 0) {
        char msg[256];
        int len = localUdp.read(msg, sizeof(msg) - 1);
        if (len > 0) {
            msg[len] = '\0';
            if (strstr(msg, "\"" RADAR_DEVICE_ID "\"") != nullptr) {
                handleLocationJson(msg, "udp", true);
            }
        }
        packetSize = localUdp.parsePacket();
    }
}

void ensureWifiAndMqtt(unsigned long now) {
    if (WiFi.status() != WL_CONNECTED) {
        udpListening = false;
        if (lastWifiAttempt == 0 || (now - lastWifiAttempt >= WIFI_RETRY_MS)) {
            lastWifiAttempt = now;
            Serial.printf("[WiFi] Connecting to %s...\n", WIFI_SSID);
            WiFi.begin(WIFI_SSID, WIFI_PASS);
        }
        return;
    }

    if (!udpListening) {
        if (localUdp.begin(LOCAL_TRACK_PORT)) {
            udpListening = true;
            Serial.printf("[UDP] Listening for radar_1 tracking on port %u\n", LOCAL_TRACK_PORT);
        }
    }

    if (!mqttClient.connected()) {
        if (lastMqttAttempt == 0 || (now - lastMqttAttempt >= MQTT_RETRY_MS)) {
            lastMqttAttempt = now;
            String clientId = String("monitorx-servo-") + String(random(0xffff), HEX);
            Serial.printf("[MQTT] Connecting to %s:%u...\n", MQTT_HOST, MQTT_PORT);
            if (mqttClient.connect(clientId.c_str(), MQTT_USER, MQTT_PASS)) {
                mqttClient.subscribe(TOPIC_EVENT);
                if (FOLLOW_LIVE_TELEMETRY) {
                    mqttClient.subscribe(TOPIC_TELEMETRY);
                }
                Serial.printf("[MQTT] Subscribed to %s\n", TOPIC_EVENT);
            } else {
                Serial.printf("[MQTT] Connect failed, rc=%d\n", mqttClient.state());
            }
        }
        return;
    }

    mqttClient.loop();
}

void setup() {
    Serial.begin(115200);
    delay(1200); // Wait for ESP32-S3 USB CDC Serial Monitor to attach

    // Boot connection check: center -> -30 deg -> +30 deg -> center, then detach
    attachServoIfNeeded();
    Serial.printf("[Servo] Boot self-test on GPIO %d (attached=%s)...\n", SERVO_PIN, servoAttached ? "yes" : "no");
    writeServoDeg(SERVO_CENTER_DEG);
    delay(450);
    writeServoDeg(constrain(SERVO_CENTER_DEG - 30, SERVO_MIN_DEG, SERVO_MAX_DEG));
    delay(450);
    writeServoDeg(constrain(SERVO_CENTER_DEG + 30, SERVO_MIN_DEG, SERVO_MAX_DEG));
    delay(550);
    writeServoDeg(SERVO_CENTER_DEG);
    delay(450);
    detachServo();
    Serial.println("[Servo] Boot self-test complete (centered at 90 deg)");

    WiFi.mode(WIFI_STA);
    WiFi.begin(WIFI_SSID, WIFI_PASS);
    Serial.printf("[WiFi] Connecting to %s", WIFI_SSID);
    unsigned long start = millis();
    while (WiFi.status() != WL_CONNECTED && (millis() - start < 8000)) {
        delay(250);
        Serial.print(".");
    }
    Serial.println();
    if (WiFi.status() == WL_CONNECTED) {
        Serial.printf("[WiFi] Connected IP: %s\n", WiFi.localIP().toString().c_str());
    }

    tlsClient.setInsecure();
    mqttClient.setServer(MQTT_HOST, MQTT_PORT);
    mqttClient.setBufferSize(1536);
    mqttClient.setCallback(onMqttMessage);

    Serial.println("System Initialized: ESP32-S3 Servo Tracker listening via MQTT");
}

void loop() {
    unsigned long now = millis();
    ensureWifiAndMqtt(now);
    readLocalUdp();
    updateServoMotion(now);
    delay(10);
}

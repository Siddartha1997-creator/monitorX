#include <Arduino.h>
#include <ESP32Servo.h>
#include <PubSubClient.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <WiFiUdp.h>
#include <math.h>
#include <stdlib.h>
#include <string.h>
#include "secrets.h"

#define RADAR_DEVICE_ID "radar_1"

constexpr char TOPIC_EVENT[] = "monitorx/" RADAR_DEVICE_ID "/event";
constexpr char TOPIC_TELEMETRY[] = "monitorx/" RADAR_DEVICE_ID "/telemetry";
constexpr uint16_t LOCAL_TRACK_PORT = 4210;
constexpr bool FOLLOW_LIVE_TELEMETRY = true; // Also track MQTT telemetry if UI stream is open

Servo targetServo;
WiFiClientSecure tlsClient;
PubSubClient mqttClient(tlsClient);
WiFiUDP localUdp;

// Pin & mount configuration (keep 13 for test; switch to 21 when camera is attached)
constexpr int SERVO_PIN = 13;
constexpr bool INVERT_SERVO = false;
constexpr int SERVO_OFFSET_DEG = 0;

// Tracking & performance parameters
constexpr int MIN_X_MM = -3000;
constexpr int MAX_X_MM = 3000;
constexpr int DEADBAND_MM = 35; // Ignores minor target jitter

// Fixed-point smoothing (SCALE = 256; ALPHA_NUM = 64 -> ~0.25 weight)
constexpr int SCALE = 256;
constexpr int ALPHA_NUM = 64;

constexpr unsigned long SERVO_INTERVAL_MS = 20;     // Matches standard 50Hz frame rate
constexpr unsigned long LOG_INTERVAL_MS = 150;      // Rate-limits UART TX traffic
constexpr unsigned long NO_TARGET_LOG_MS = 2000;
constexpr unsigned long RETURN_CENTER_MS = 5000;    // 0 disables auto-center
constexpr unsigned long WIFI_RETRY_MS = 15000;
constexpr unsigned long MQTT_RETRY_MS = 5000;

int fixedFilteredAngle = 90 * SCALE;
int lastAppliedAngle = 90;
int lastStableX = 0;
int latestRawX = 0;
int latestRawY = 0;
uint16_t latestDistMm = 0;
float latestRadarAngleDeg = 0.0f;
bool hasRadarAngle = false;
bool hasStableX = false;

bool udpListening = false;
unsigned long udpRxCount = 0;
unsigned long mqttRxCount = 0;
unsigned long lastUdpHelloMs = 0;
unsigned long lastServoUpdate = 0;
unsigned long lastLogTime = 0;
unsigned long lastNoTargetMsg = 0;
unsigned long lastValidTargetTime = 0;
unsigned long lastWifiAttempt = 0;
unsigned long lastMqttAttempt = 0;

int smoothAngleFixed(int targetAngle) {
    int targetScaled = targetAngle * SCALE;
    fixedFilteredAngle += ((targetScaled - fixedFilteredAngle) * ALPHA_NUM) / SCALE;
    return (fixedFilteredAngle + (SCALE / 2)) / SCALE;
}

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

void updateTargetFromRadar(int rawX, int rawY, uint16_t distMm, float radarAngleDeg, bool usePolarAngle, const char *source, const char *eventName) {
    lastValidTargetTime = millis();
    latestRawX = constrain(rawX, MIN_X_MM, MAX_X_MM);
    latestRawY = rawY;
    latestDistMm = distMm;
    latestRadarAngleDeg = radarAngleDeg;
    hasRadarAngle = usePolarAngle;

    if (!hasStableX || abs(latestRawX - lastStableX) >= DEADBAND_MM) {
        lastStableX = latestRawX;
        hasStableX = true;
    }

    Serial.printf(
        "[%s:%s] X=%d mm Y=%d mm Dist=%u mm Angle=%.1f deg -> target servo\n",
        source,
        eventName,
        latestRawX,
        latestRawY,
        latestDistMm,
        latestRadarAngleDeg
    );
}

void clearTarget(const char *reason) {
    if (!hasStableX && lastAppliedAngle == 90) {
        return;
    }
    hasStableX = false;
    hasRadarAngle = false;
    fixedFilteredAngle = 90 * SCALE;
    if (lastAppliedAngle != 90) {
        targetServo.write(90);
        lastAppliedAngle = 90;
    }
    Serial.printf("%s: Servo centered at 90 deg.\n", reason);
}

void handleLocationJson(const char *msg, const char *source, bool checkTelemetryCount) {
    char eventName[24] = "telemetry";
    extractJsonString(msg, "event", eventName, sizeof(eventName));

    if (strcmp(eventName, "cleared") == 0) {
        clearTarget("Room cleared");
        return;
    }

    double xVal = 0.0, yVal = 0.0, distVal = 0.0, angleVal = 0.0, countVal = 0.0;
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

    updateTargetFromRadar(
        static_cast<int>(lround(xVal)),
        static_cast<int>(lround(yVal)),
        static_cast<uint16_t>(lround(distVal)),
        static_cast<float>(angleVal),
        true,
        source,
        eventName
    );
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

    mqttRxCount++;
    handleLocationJson(msg, "MQTT", isTelemetryTopic);
}

void sendUdpServoHello() {
    if (!udpListening || WiFi.status() != WL_CONNECTED) {
        return;
    }
    uint32_t ip = static_cast<uint32_t>(WiFi.localIP());
    uint32_t mask = static_cast<uint32_t>(WiFi.subnetMask());
    if (ip == 0 || mask == 0) {
        return;
    }
    IPAddress bcast(ip | ~mask);
    char hello[64];
    int len = snprintf(hello, sizeof(hello), "{\"servo_hello\":\"%s\"}", RADAR_DEVICE_ID);
    if (len > 0 && localUdp.beginPacket(bcast, LOCAL_TRACK_PORT)) {
        localUdp.write(reinterpret_cast<const uint8_t *>(hello), static_cast<size_t>(len));
        localUdp.endPacket();
    }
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
            if (strstr(msg, "\"" RADAR_DEVICE_ID "\"") != nullptr && strstr(msg, "\"servo_hello\"") == nullptr) {
                udpRxCount++;
                handleLocationJson(msg, "UDP", true);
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
            Serial.printf("[UDP] Listening for %s on port %u\n", RADAR_DEVICE_ID, LOCAL_TRACK_PORT);
            sendUdpServoHello();
            lastUdpHelloMs = now;
        }
    } else if (now - lastUdpHelloMs >= 5000) {
        lastUdpHelloMs = now;
        sendUdpServoHello();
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
    delay(1500);

    // Allocate timer and attach servo
    ESP32PWM::allocateTimer(0);
    targetServo.setPeriodHertz(50);
    targetServo.attach(SERVO_PIN, 500, 2400);

    // Turn servo on switch-on to confirm power and signal connections
    Serial.printf("Servo startup sweep on GPIO %d...\n", SERVO_PIN);
    targetServo.write(90);
    delay(400);
    targetServo.write(45);
    delay(500);
    targetServo.write(135);
    delay(600);
    targetServo.write(90);
    lastAppliedAngle = 90;
    lastValidTargetTime = millis();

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

    Serial.println("System Initialized: ESP32-S3 Servo Tracker (UDP + MQTT + Serial test) Active");
}

void loop() {
    unsigned long now = millis();

    ensureWifiAndMqtt(now);
    readLocalUdp();

    // Optional manual X test over Serial (e.g. type -1500 or 1500)
    if (Serial.available() > 0) {
        int detectedX = constrain(Serial.parseInt(), MIN_X_MM, MAX_X_MM);
        while (Serial.available() > 0 && (Serial.peek() == '\n' || Serial.peek() == '\r')) {
            Serial.read();
        }
        updateTargetFromRadar(detectedX, 0, 0, 0.0f, false, "Serial", "manual");
    }

    if (hasStableX) {
        int rawTargetAngle = hasRadarAngle
            ? static_cast<int>(lroundf(INVERT_SERVO ? (90.0f + latestRadarAngleDeg) : (90.0f - latestRadarAngleDeg)))
            : map(lastStableX, MIN_X_MM, MAX_X_MM, INVERT_SERVO ? 0 : 180, INVERT_SERVO ? 180 : 0);
        int mappedAngle = constrain(rawTargetAngle + SERVO_OFFSET_DEG, 0, 180);
        int smoothedAngle = constrain(smoothAngleFixed(mappedAngle), 0, 180);

        if (now - lastServoUpdate >= SERVO_INTERVAL_MS) {
            lastServoUpdate = now;
            if (smoothedAngle != lastAppliedAngle) {
                targetServo.write(smoothedAngle);
                lastAppliedAngle = smoothedAngle;
            }
        }

        if (now - lastLogTime >= LOG_INTERVAL_MS) {
            lastLogTime = now;
            Serial.printf("Raw X: %d mm | Stable X: %d mm | Servo Angle: %d\n",
                          latestRawX, lastStableX, lastAppliedAngle);
        }

        if (RETURN_CENTER_MS > 0 && (now - lastValidTargetTime >= RETURN_CENTER_MS)) {
            clearTarget("No target timeout");
        }
    } else if (now - lastNoTargetMsg >= NO_TARGET_LOG_MS) {
        lastNoTargetMsg = now;
        Serial.printf(
            "Waiting for target... (WiFi=%s IP=%s MQTT=%s UDP_rx=%lu MQTT_rx=%lu Angle=%d)\n",
            WiFi.status() == WL_CONNECTED ? "OK" : "DOWN",
            WiFi.localIP().toString().c_str(),
            mqttClient.connected() ? "OK" : "DOWN",
            udpRxCount,
            mqttRxCount,
            lastAppliedAngle
        );
    }
}

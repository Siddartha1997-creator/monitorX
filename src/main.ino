#include <Arduino.h>
#include <ESP32Servo.h>
#include <HTTPClient.h>
#include <LD2450.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <math.h>
#include "secrets.h"

#define FIRMWARE_VERSION "1.1.0"
#define DEVICE_ID "radar_1"

LD2450 ld2450;
Servo targetServo;

// Pin configuration (Classic ESP32: RX2 = GPIO 16, TX2 = GPIO 17)
constexpr int RADAR_RX_PIN = 16;
constexpr int RADAR_TX_PIN = 17;
constexpr int SERVO_PIN = 13;

// Tracking & smoothing parameters
constexpr int MIN_X_MM = -3000;
constexpr int MAX_X_MM = 3000;
constexpr int DEADBAND_MM = 40;          // Ignore micro-fluctuations in X
constexpr float SMOOTHING_ALPHA = 0.25f; // 0.0 (slow/smooth) to 1.0 (instant/raw)
constexpr unsigned long UPDATE_INTERVAL_MS = 30;
constexpr unsigned long NO_TARGET_LOG_MS = 1000;
constexpr unsigned long RETURN_CENTER_MS = 5000; // 0 disables auto-center

// Telemetry batching & upload parameters
constexpr unsigned long TELEMETRY_SAMPLE_MS = 250;
constexpr unsigned long TELEMETRY_FLUSH_MS = 5000;
constexpr unsigned long WIFI_RETRY_MS = 5000;
constexpr size_t MAX_BATCH_FRAMES = 20;

struct TelemetryFrame {
    unsigned long t_ms;
    int target_index;
    bool valid;
    int x_mm;
    int y_mm;
    int speed_cms;
    uint16_t distance_mm;
    uint16_t resolution_mm;
    int stable_x_mm;
    int servo_angle;
    int target_count;
};

portMUX_TYPE telemetryMux = portMUX_INITIALIZER_UNLOCKED;
TelemetryFrame frameQueue[MAX_BATCH_FRAMES];
size_t frameQueueCount = 0;
TelemetryFrame latestSnapshot = {0, 0, false, 0, 0, 0, 0, 0, 0, 90, 0};
bool hasTelemetryUpdate = false;

float filteredAngle = 90.0f;
int lastAppliedAngle = 90;
int lastStableX = 0;
bool hasStableX = false;

unsigned long lastServoUpdate = 0;
unsigned long lastNoTargetMsg = 0;
unsigned long lastValidTargetTime = 0;
unsigned long lastTelemetrySample = 0;

void queueTelemetrySample(const TelemetryFrame &sample) {
    portENTER_CRITICAL(&telemetryMux);
    latestSnapshot = sample;
    hasTelemetryUpdate = true;
    if (frameQueueCount < MAX_BATCH_FRAMES) {
        frameQueue[frameQueueCount++] = sample;
    } else {
        // Shift left to retain the most recent frames if upload is delayed
        for (size_t i = 1; i < MAX_BATCH_FRAMES; i++) {
            frameQueue[i - 1] = frameQueue[i];
        }
        frameQueue[MAX_BATCH_FRAMES - 1] = sample;
    }
    portEXIT_CRITICAL(&telemetryMux);
}

void ensureWifiConnected(unsigned long &lastAttemptMs) {
    if (WiFi.status() == WL_CONNECTED) {
        return;
    }
    unsigned long now = millis();
    if (lastAttemptMs != 0 && (now - lastAttemptMs < WIFI_RETRY_MS)) {
        return;
    }
    lastAttemptMs = now;
    Serial.printf("Connecting to WiFi (%s)...\n", WIFI_SSID);
    WiFi.disconnect(false);
    WiFi.begin(WIFI_SSID, WIFI_PASS);
}

bool appendEscapedFrames(char *dest, size_t destSize, const TelemetryFrame *frames, size_t count) {
    size_t pos = 0;
    auto appendStr = [&](const char *s) -> bool {
        while (*s) {
            if (pos + 2 >= destSize) {
                return false;
            }
            if (*s == '"' || *s == '\\') {
                dest[pos++] = '\\';
            }
            dest[pos++] = *s++;
        }
        return true;
    };

    if (!appendStr("[")) {
        return false;
    }

    char item[160];
    for (size_t i = 0; i < count; i++) {
        int written = snprintf(
            item,
            sizeof(item),
            "%s{\"t\":%lu,\"i\":%d,\"v\":%s,\"x\":%d,\"y\":%d,\"s\":%d,\"d\":%u,\"r\":%u,\"a\":%d}",
            (i > 0) ? "," : "",
            frames[i].t_ms,
            frames[i].target_index,
            frames[i].valid ? "true" : "false",
            frames[i].x_mm,
            frames[i].y_mm,
            frames[i].speed_cms,
            frames[i].distance_mm,
            frames[i].resolution_mm,
            frames[i].servo_angle
        );
        if (written < 0 || static_cast<size_t>(written) >= sizeof(item) || !appendStr(item)) {
            break;
        }
    }

    if (!appendStr("]")) {
        return false;
    }
    dest[pos] = '\0';
    return true;
}

void telemetryUploadTask(void * /* parameter */) {
    static TelemetryFrame batch[MAX_BATCH_FRAMES];
    static char escapedFrames[2400];
    static char payload[3200];

    WiFi.mode(WIFI_STA);
    unsigned long lastWifiAttempt = 0;
    unsigned long lastFlushMs = millis();

    for (;;) {
        ensureWifiConnected(lastWifiAttempt);

        size_t batchCount = 0;
        TelemetryFrame snapshot{};
        bool shouldFlush = false;

        portENTER_CRITICAL(&telemetryMux);
        unsigned long now = millis();
        if (hasTelemetryUpdate &&
            (frameQueueCount >= MAX_BATCH_FRAMES || (now - lastFlushMs >= TELEMETRY_FLUSH_MS))) {
            batchCount = frameQueueCount;
            for (size_t i = 0; i < batchCount; i++) {
                batch[i] = frameQueue[i];
            }
            frameQueueCount = 0;
            snapshot = latestSnapshot;
            hasTelemetryUpdate = false;
            shouldFlush = true;
        }
        portEXIT_CRITICAL(&telemetryMux);

        if (shouldFlush && WiFi.status() == WL_CONNECTED) {
            lastFlushMs = millis();
            if (!appendEscapedFrames(escapedFrames, sizeof(escapedFrames), batch, batchCount)) {
                snprintf(escapedFrames, sizeof(escapedFrames), "[]");
            }

            int len = snprintf(
                payload,
                sizeof(payload),
                "{\"device_id\":\"%s\",\"firmware_version\":\"%s\","
                "\"uptime_ms\":%lu,\"wifi_rssi\":%d,\"target_count\":%d,"
                "\"target_index\":%d,\"target_valid\":%s,\"x_mm\":%d,\"y_mm\":%d,"
                "\"speed_cms\":%d,\"distance_mm\":%.2f,\"resolution_mm\":%u,"
                "\"stable_x_mm\":%d,\"servo_angle\":%d,\"frames\":\"%s\"}",
                DEVICE_ID,
                FIRMWARE_VERSION,
                snapshot.t_ms,
                static_cast<int>(WiFi.RSSI()),
                snapshot.target_count,
                snapshot.target_index,
                snapshot.valid ? "true" : "false",
                snapshot.x_mm,
                snapshot.y_mm,
                snapshot.speed_cms,
                static_cast<double>(snapshot.distance_mm),
                snapshot.resolution_mm,
                snapshot.stable_x_mm,
                snapshot.servo_angle,
                escapedFrames
            );

            if (len > 0 && static_cast<size_t>(len) < sizeof(payload)) {
                WiFiClientSecure client;
                client.setInsecure(); // Appwrite Cloud TLS without pinning rotating edge certs
                client.setTimeout(5000);

                HTTPClient http;
                http.setReuse(false);
                http.setTimeout(5000);
                if (http.begin(client, INGEST_URL)) {
                    http.addHeader("Content-Type", "application/json");
                    http.addHeader("x-device-secret", DEVICE_SECRET);
                    int httpCode = http.POST(reinterpret_cast<uint8_t *>(payload), static_cast<size_t>(len));
                    if (httpCode > 0) {
                        Serial.printf("Telemetry POST -> HTTP %d (%u frames)\n", httpCode, static_cast<unsigned>(batchCount));
                    } else {
                        Serial.printf("Telemetry POST failed: %s\n", http.errorToString(httpCode).c_str());
                    }
                    http.end();
                } else {
                    Serial.println("Telemetry HTTP begin() failed");
                }
            }
        }

        vTaskDelay(pdMS_TO_TICKS(200));
    }
}

void setup() {
    Serial.begin(115200);
    delay(200);

    // Initialize UART2 for HLK-LD2450 (256000 baud, 8N1)
    Serial2.begin(256000, SERIAL_8N1, RADAR_RX_PIN, RADAR_TX_PIN);
    ld2450.begin(Serial2);

    // Allocate timer and attach servo
    ESP32PWM::allocateTimer(0);
    targetServo.setPeriodHertz(50);
    targetServo.attach(SERVO_PIN, 500, 2400);

    targetServo.write(lastAppliedAngle);
    lastValidTargetTime = millis();

    // Run Wi-Fi & HTTPS ingestion on Core 0 so radar/servo tracking stays real-time on Core 1
    xTaskCreatePinnedToCore(
        telemetryUploadTask,
        "telemetry_upload",
        10240,
        nullptr,
        1,
        nullptr,
        0
    );

    Serial.println("System Initialized: ESP32 LD2450 Tracking & Telemetry Active");
}

void loop() {
    int foundTargets = ld2450.read();
    bool trackedValidTarget = false;
    int validCount = 0;
    int primaryIndex = 0;
    LD2450::RadarTarget primaryTarget{};

    if (foundTargets > 0) {
        int limit = min(foundTargets, LD2450_MAX_SENSOR_TARGETS);
        for (int i = 0; i < limit; i++) {
            LD2450::RadarTarget target = ld2450.getTarget(i);
            if (!target.valid) {
                continue;
            }
            validCount++;
            if (!trackedValidTarget) {
                trackedValidTarget = true;
                primaryIndex = i;
                primaryTarget = target;
            }
        }
    }

    unsigned long now = millis();

    if (trackedValidTarget) {
        lastValidTargetTime = now;

        int targetX = constrain(primaryTarget.x, MIN_X_MM, MAX_X_MM);

        // Apply deadband to reduce jitter when stationary
        if (!hasStableX || abs(targetX - lastStableX) >= DEADBAND_MM) {
            lastStableX = targetX;
            hasStableX = true;
        }

        // Map X (-3000..3000 mm) to servo angle (180..0 deg)
        // Swap 180 and 0 if direction is reversed on your mount
        int rawAngle = map(lastStableX, MIN_X_MM, MAX_X_MM, 180, 0);
        rawAngle = constrain(rawAngle, 0, 180);

        // Exponential moving average for smooth motion
        filteredAngle = (SMOOTHING_ALPHA * rawAngle) +
                        ((1.0f - SMOOTHING_ALPHA) * filteredAngle);

        if (now - lastServoUpdate >= UPDATE_INTERVAL_MS) {
            int nextAngle = constrain(static_cast<int>(lroundf(filteredAngle)), 0, 180);
            if (nextAngle != lastAppliedAngle) {
                targetServo.write(nextAngle);
                lastAppliedAngle = nextAngle;
            }
            lastServoUpdate = now;

            Serial.printf("Target %d -> X: %d mm (stable: %d mm) | Angle: %d\n",
                          primaryIndex, primaryTarget.x, lastStableX, lastAppliedAngle);
        }

        if (now - lastTelemetrySample >= TELEMETRY_SAMPLE_MS) {
            lastTelemetrySample = now;
            TelemetryFrame sample{
                now,
                primaryIndex,
                true,
                primaryTarget.x,
                primaryTarget.y,
                primaryTarget.speed,
                primaryTarget.distance,
                primaryTarget.resolution,
                lastStableX,
                lastAppliedAngle,
                validCount
            };
            queueTelemetrySample(sample);
        }
    } else {
        if (now - lastNoTargetMsg >= NO_TARGET_LOG_MS) {
            Serial.println("Searching... No valid targets in range.");
            lastNoTargetMsg = now;
        }

        // Optional: return to center after timeout
        if (RETURN_CENTER_MS > 0 && (now - lastValidTargetTime >= RETURN_CENTER_MS)) {
            hasStableX = false;
            filteredAngle = 90.0f;
            if (lastAppliedAngle != 90) {
                targetServo.write(90);
                lastAppliedAngle = 90;
                Serial.println("No target timeout: Servo returned to 90 deg.");
            }
        }

        if (now - lastTelemetrySample >= TELEMETRY_FLUSH_MS) {
            lastTelemetrySample = now;
            TelemetryFrame sample{
                now,
                0,
                false,
                0,
                0,
                0,
                0,
                0,
                lastStableX,
                lastAppliedAngle,
                0
            };
            queueTelemetrySample(sample);
        }
    }
}

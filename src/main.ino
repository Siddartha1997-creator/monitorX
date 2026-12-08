#include <LD2450.h>
#include <math.h>
#include <WiFi.h>
#include <HTTPClient.h>

LD2450 ld2450;

// Hardcoded credentials from secrets.h (do not commit/push to public repo)
constexpr char WIFI_SSID[] = "SteeL_2G";
constexpr char WIFI_PASS[] = "$$Dec@2024$$";
constexpr char DEVICE_SECRET[] = "dd05ec13be6e9dd3b20e824130570df41817a9014c4eda208a0d4ece2d2e4838";
constexpr char INGEST_URL[] = "https://monitorx.sgp.appwrite.run/";
constexpr char DEVICE_ID[] = "radar_1";

// Pin configuration (Classic ESP32: RX2 = GPIO 16, TX2 = GPIO 17)
constexpr int RADAR_RX_PIN = 16;
constexpr int RADAR_TX_PIN = 17;

// Tracking & logging parameters
constexpr int MIN_X_MM = -3000;
constexpr int MAX_X_MM = 3000;
constexpr int DEADBAND_MM = 40; // Ignore micro-fluctuations in X
constexpr unsigned long UPDATE_INTERVAL_MS = 30;
constexpr unsigned long NO_TARGET_LOG_MS = 1000;
constexpr unsigned long API_POST_INTERVAL_MS = 5000;
constexpr unsigned long WIFI_RETRY_MS = 15000;

int lastStableX = 0;
bool hasStableX = false;

unsigned long lastTargetUpdate = 0;
unsigned long lastNoTargetMsg = 0;
unsigned long lastApiPost = 0;
unsigned long lastWifiAttempt = 0;

void connectWifi() {
    if (WiFi.status() == WL_CONNECTED) {
        return;
    }
    unsigned long now = millis();
    if (lastWifiAttempt != 0 && (now - lastWifiAttempt < WIFI_RETRY_MS)) {
        return;
    }
    lastWifiAttempt = now;
    Serial.printf("Connecting to WiFi (%s)...\n", WIFI_SSID);
    WiFi.begin(WIFI_SSID, WIFI_PASS);
}

void sendToAppwrite(
    bool valid,
    int targetIndex,
    int targetCount,
    int xMm,
    int yMm,
    int speedCms,
    uint16_t distMm,
    uint16_t resMm,
    int stableXMm,
    float angleDeg
) {
    if (WiFi.status() != WL_CONNECTED) {
        connectWifi();
        return;
    }

    char framesJson[160];
    if (valid) {
        snprintf(
            framesJson,
            sizeof(framesJson),
            "[{\\\"t\\\":%lu,\\\"x\\\":%d,\\\"y\\\":%d,\\\"d\\\":%u,\\\"a\\\":%.1f}]",
            millis(),
            xMm,
            yMm,
            distMm,
            angleDeg
        );
    } else {
        snprintf(framesJson, sizeof(framesJson), "[]");
    }

    char payload[512];
    int len = snprintf(
        payload,
        sizeof(payload),
        "{\"device_id\":\"%s\",\"uptime_ms\":%lu,\"wifi_rssi\":%d,"
        "\"target_count\":%d,\"target_index\":%d,\"target_valid\":%s,"
        "\"x_mm\":%d,\"y_mm\":%d,\"speed_cms\":%d,\"distance_mm\":%u,"
        "\"resolution_mm\":%u,\"stable_x_mm\":%d,\"frames\":\"%s\"}",
        DEVICE_ID,
        millis(),
        static_cast<int>(WiFi.RSSI()),
        targetCount,
        targetIndex,
        valid ? "true" : "false",
        xMm,
        yMm,
        speedCms,
        distMm,
        resMm,
        stableXMm,
        framesJson
    );

    if (len <= 0 || static_cast<size_t>(len) >= sizeof(payload)) {
        return;
    }

    HTTPClient http;
    http.setTimeout(5000);
    if (!http.begin(INGEST_URL)) {
        Serial.println("HTTPClient begin() failed");
        return;
    }

    http.addHeader("Content-Type", "application/json");
    http.addHeader("x-device-secret", DEVICE_SECRET);

    int httpCode = http.POST(reinterpret_cast<uint8_t *>(payload), static_cast<size_t>(len));
    if (httpCode > 0) {
        Serial.printf("Appwrite API -> HTTP %d\n", httpCode);
        if (httpCode >= 400) {
            Serial.printf("API error: %s\n", http.getString().c_str());
        }
    } else {
        Serial.printf("Appwrite API failed: %s\n", http.errorToString(httpCode).c_str());
    }
    http.end();
}

void setup() {
    Serial.begin(115200);
    delay(200);

    WiFi.mode(WIFI_STA);
    WiFi.begin(WIFI_SSID, WIFI_PASS);
    Serial.printf("Connecting to WiFi (%s)", WIFI_SSID);
    unsigned long start = millis();
    while (WiFi.status() != WL_CONNECTED && (millis() - start < 10000)) {
        delay(250);
        Serial.print(".");
    }
    Serial.println();
    if (WiFi.status() == WL_CONNECTED) {
        Serial.printf("WiFi connected! IP: %s\n", WiFi.localIP().toString().c_str());
    } else {
        Serial.println("WiFi still connecting in background...");
    }

    // Initialize UART2 for HLK-LD2450 (256000 baud, 8N1)
    Serial2.begin(256000, SERIAL_8N1, RADAR_RX_PIN, RADAR_TX_PIN);
    ld2450.begin(Serial2);

    Serial.println("System Initialized: ESP32 LD2450 Tracking Mode Active");
}

static int16_t decodeLD2450Signed(int16_t raw) {
    uint16_t bits = static_cast<uint16_t>(raw);
    int16_t mag = static_cast<int16_t>(bits & 0x7FFF);
    return (bits & 0x8000) ? mag : static_cast<int16_t>(-mag);
}

void loop() {
    int foundTargets = ld2450.read();
    bool trackedValidTarget = false;
    int validCount = 0;
    int primaryIndex = 0;
    LD2450::RadarTarget primaryTarget{};

    if (foundTargets > 0) {
        int limit = min(foundTargets, 4);
        for (int i = 0; i < limit; i++) {
            LD2450::RadarTarget target = ld2450.getTarget(i);

            if (target.valid) {
                // HLK-LD2450 encodes X, Y, and speed as sign-magnitude (bit 15 = 1 positive, 0 negative),
                // whereas HLK-LD2450@1.1.0 casts raw bytes as two's complement.
                target.x = decodeLD2450Signed(target.x);
                target.y = decodeLD2450Signed(target.y);
                target.speed = decodeLD2450Signed(target.speed);
                target.distance = static_cast<uint16_t>(lroundf(hypotf(target.x, target.y)));

                validCount++;
                if (!trackedValidTarget) {
                    trackedValidTarget = true;
                    primaryIndex = i;
                    primaryTarget = target;
                }
            }
        }
    }

    unsigned long now = millis();

    if (trackedValidTarget) {
        int targetX = constrain(primaryTarget.x, MIN_X_MM, MAX_X_MM);

        // Apply deadband to reduce jitter when stationary
        if (!hasStableX || abs(targetX - lastStableX) >= DEADBAND_MM) {
            lastStableX = targetX;
            hasStableX = true;
        }

        float angleDeg = atan2f(static_cast<float>(primaryTarget.x), static_cast<float>(primaryTarget.y)) * (180.0f / PI);

        if (now - lastTargetUpdate >= UPDATE_INTERVAL_MS) {
            lastTargetUpdate = now;
            Serial.printf("Target %d -> X: %d mm (stable: %d mm) | Y: %d mm | Dist: %u mm | Angle: %.1f deg\n",
                          primaryIndex, primaryTarget.x, lastStableX, primaryTarget.y, primaryTarget.distance, angleDeg);
        }

        if (now - lastApiPost >= API_POST_INTERVAL_MS) {
            lastApiPost = now;
            sendToAppwrite(
                true,
                primaryIndex,
                validCount,
                primaryTarget.x,
                0,
                primaryTarget.speed,
                primaryTarget.distance,
                primaryTarget.resolution,
                lastStableX,
                angleDeg
            );
        }
    } else {
        hasStableX = false;

        if (now - lastNoTargetMsg >= NO_TARGET_LOG_MS) {
            Serial.println("Searching... No valid targets in range.");
            lastNoTargetMsg = now;
        }

        if (now - lastApiPost >= API_POST_INTERVAL_MS) {
            lastApiPost = now;
            sendToAppwrite(false, 0, 0, 0, 0, 0, 0, 0, lastStableX, 0.0f);
        }
    }
    delay(500);
}

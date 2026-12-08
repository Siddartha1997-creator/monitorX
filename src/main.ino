#include <LD2450.h>
#include <math.h>

LD2450 ld2450;

// Pin configuration (Classic ESP32: RX2 = GPIO 16, TX2 = GPIO 17)
constexpr int RADAR_RX_PIN = 16;
constexpr int RADAR_TX_PIN = 17;

// Tracking & logging parameters
constexpr int MIN_X_MM = -3000;
constexpr int MAX_X_MM = 3000;
constexpr int DEADBAND_MM = 40; // Ignore micro-fluctuations in X
constexpr unsigned long UPDATE_INTERVAL_MS = 30;
constexpr unsigned long NO_TARGET_LOG_MS = 1000;

int lastStableX = 0;
bool hasStableX = false;

unsigned long lastTargetUpdate = 0;
unsigned long lastNoTargetMsg = 0;

void setup() {
    Serial.begin(115200);
    delay(200);

    // Initialize UART2 for HLK-LD2450 (256000 baud, 8N1)
    Serial2.begin(256000, SERIAL_8N1, RADAR_RX_PIN, RADAR_TX_PIN);
    ld2450.begin(Serial2);

    Serial.println("System Initialized: ESP32 LD2450 Tracking Mode Active");
}

void loop() {
    int foundTargets = ld2450.read();
    bool trackedValidTarget = false;

    if (foundTargets > 0) {
        for (int i = 0; i < foundTargets; i++) {
            LD2450::RadarTarget target = ld2450.getTarget(i);

            if (target.valid) {
                trackedValidTarget = true;

                int targetX = constrain(target.x, MIN_X_MM, MAX_X_MM);

                // Apply deadband to reduce jitter when stationary
                if (!hasStableX || abs(targetX - lastStableX) >= DEADBAND_MM) {
                    lastStableX = targetX;
                    hasStableX = true;
                }

                if (millis() - lastTargetUpdate >= UPDATE_INTERVAL_MS) {
                    lastTargetUpdate = millis();
                    float angleDeg = atan2f(static_cast<float>(target.x), static_cast<float>(target.y)) * (180.0f / PI);
                    Serial.printf("Target %d -> X: %d mm (stable: %d mm) | Y: %d mm | Dist: %u mm | Angle: %.1f deg\n",
                                  i, target.x, lastStableX, target.y, target.distance, angleDeg);
                }

                break; // Track first valid target
            }
        }
    }

    if (!trackedValidTarget) {
        hasStableX = false;
        unsigned long now = millis();

        if (now - lastNoTargetMsg >= NO_TARGET_LOG_MS) {
            Serial.println("Searching... No valid targets in range.");
            lastNoTargetMsg = now;
        }
    }
    delay(500);
}

#include <LD2450.h>
#include <ESP32Servo.h>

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

float filteredAngle = 90.0f;
int lastAppliedAngle = 90;
int lastStableX = 0;
bool hasStableX = false;

unsigned long lastServoUpdate = 0;
unsigned long lastNoTargetMsg = 0;
unsigned long lastValidTargetTime = 0;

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
                lastValidTargetTime = millis();

                int targetX = constrain(target.x, MIN_X_MM, MAX_X_MM);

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

                if (millis() - lastServoUpdate >= UPDATE_INTERVAL_MS) {
                    int nextAngle = constrain((int)lroundf(filteredAngle), 0, 180);
                    if (nextAngle != lastAppliedAngle) {
                        targetServo.write(nextAngle);
                        lastAppliedAngle = nextAngle;
                    }
                    lastServoUpdate = millis();

                    Serial.printf("Target %d -> X: %d mm (stable: %d mm) | Angle: %d\n",
                                  i, target.x, lastStableX, lastAppliedAngle);
                }

                break; // Track first valid target
            }
        }
    }

    if (!trackedValidTarget) {
        unsigned long now = millis();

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
    }
}
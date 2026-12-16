#include <Arduino.h>
#include <ESP32Servo.h>

Servo targetServo;

// Pin configuration
constexpr int SERVO_PIN = 13;

// Tracking & smoothing parameters
constexpr int MIN_X_MM = -3000;
constexpr int MAX_X_MM = 3000;
constexpr int DEADBAND_MM = 35; // Ignores minor target jitter

// Fixed-point smoothing (SCALE = 256; ALPHA_NUM = 64 -> ~0.25 weight)
constexpr int SCALE = 256;
constexpr int ALPHA_NUM = 64;

constexpr unsigned long SERVO_INTERVAL_MS = 20;   // Matches standard 50Hz frame rate
constexpr unsigned long LOG_INTERVAL_MS = 150;    // Rate-limits UART TX traffic
constexpr unsigned long NO_TARGET_LOG_MS = 1000;
constexpr unsigned long RETURN_CENTER_MS = 5000;  // 0 disables auto-center

int fixedFilteredAngle = 90 * SCALE;
int lastAppliedAngle = 90;
int lastStableX = 0;
int latestRawX = 0;
bool hasStableX = false;

unsigned long lastServoUpdate = 0;
unsigned long lastLogTime = 0;
unsigned long lastNoTargetMsg = 0;
unsigned long lastValidTargetTime = 0;

// Standalone test target state (cycles X coordinates so the servo moves on boot)
int demoX = 0;
unsigned long lastDemoSwitch = 0;

int smoothAngleFixed(int targetAngle) {
    int targetScaled = targetAngle * SCALE;
    fixedFilteredAngle += ((targetScaled - fixedFilteredAngle) * ALPHA_NUM) / SCALE;
    return (fixedFilteredAngle + (SCALE / 2)) / SCALE;
}

void applyTargetX(int rawX, unsigned long now) {
    lastValidTargetTime = now;
    latestRawX = constrain(rawX, MIN_X_MM, MAX_X_MM);

    if (!hasStableX || abs(latestRawX - lastStableX) >= DEADBAND_MM) {
        lastStableX = latestRawX;
        hasStableX = true;
    }

    // Map X (-3000..3000 mm) to servo angle (180..0 deg)
    // Swap 180 and 0 if your mechanical mount is inverted
    int mappedAngle = constrain(map(lastStableX, MIN_X_MM, MAX_X_MM, 180, 0), 0, 180);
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
        Serial.printf("Raw X: %d mm | Stable X: %d mm | Angle: %d\n",
                      latestRawX, lastStableX, lastAppliedAngle);
    }
}

void handleNoTarget(unsigned long now) {
    if (now - lastNoTargetMsg >= NO_TARGET_LOG_MS) {
        lastNoTargetMsg = now;
        Serial.println("Searching... No valid targets in range.");
    }

    if (RETURN_CENTER_MS > 0 && (now - lastValidTargetTime >= RETURN_CENTER_MS)) {
        hasStableX = false;
        fixedFilteredAngle = 90 * SCALE;
        if ((now - lastServoUpdate >= SERVO_INTERVAL_MS) && lastAppliedAngle != 90) {
            lastServoUpdate = now;
            targetServo.write(90);
            lastAppliedAngle = 90;
            Serial.println("No target timeout: Servo centered at 90 deg.");
        }
    }
}

void setup() {
    Serial.begin(115200);
    delay(200);

    // Allocate timer and attach servo
    ESP32PWM::allocateTimer(0);
    targetServo.setPeriodHertz(50);
    targetServo.attach(SERVO_PIN, 500, 2400);

    targetServo.write(lastAppliedAngle);
    lastValidTargetTime = millis();
    lastDemoSwitch = millis();

    Serial.println("System Initialized: ESP32 Servo Controller Active");
}

void loop() {
    unsigned long now = millis();

    // Cycle sample X positions (0 -> -1500 -> 1500 -> 0 mm) every 2s to exercise the servo
    if (now - lastDemoSwitch >= 2000) {
        lastDemoSwitch = now;
        if (demoX == 0) {
            demoX = -1500;
        } else if (demoX == -1500) {
            demoX = 1500;
        } else {
            demoX = 0;
        }
    }

    applyTargetX(demoX, now);
}

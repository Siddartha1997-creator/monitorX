#include <Arduino.h>
#include <ESP32Servo.h>

Servo targetServo;

// Change to 21 later when camera pins are enabled
constexpr int SERVO_PIN = 13;
constexpr int SERVO_MIN_DEG = 0;
constexpr int SERVO_MAX_DEG = 180;
constexpr float SMOOTHING_ALPHA = 0.25f;
constexpr unsigned long UPDATE_INTERVAL_MS = 30;
constexpr unsigned long TARGET_HOLD_MS = 1500;

float filteredAngle = 90.0f;
int lastAppliedAngle = 90;
int targetAngle = 90;

unsigned long lastServoUpdate = 0;
unsigned long lastTargetSwitch = 0;

void setup() {
    Serial.begin(115200);
    delay(1500);

    ESP32PWM::allocateTimer(0);
    targetServo.setPeriodHertz(50);
    targetServo.attach(SERVO_PIN, 500, 2400);

    targetServo.write(lastAppliedAngle);
    lastTargetSwitch = millis();

    Serial.printf("System Initialized: ESP32-S3 Servo Test Active (GPIO %d)\n", SERVO_PIN);
}

void loop() {
    unsigned long now = millis();

    // Alternate test targets: 90 -> 45 -> 135 -> 90 to verify servo movement
    if (now - lastTargetSwitch >= TARGET_HOLD_MS) {
        lastTargetSwitch = now;
        if (targetAngle == 90) {
            targetAngle = 45;
        } else if (targetAngle == 45) {
            targetAngle = 135;
        } else {
            targetAngle = 90;
        }
        Serial.printf("New target angle: %d deg\n", targetAngle);
    }

    filteredAngle = (SMOOTHING_ALPHA * targetAngle) + ((1.0f - SMOOTHING_ALPHA) * filteredAngle);

    if (now - lastServoUpdate >= UPDATE_INTERVAL_MS) {
        lastServoUpdate = now;
        int nextAngle = constrain(static_cast<int>(lroundf(filteredAngle)), SERVO_MIN_DEG, SERVO_MAX_DEG);
        if (nextAngle != lastAppliedAngle) {
            targetServo.write(nextAngle);
            lastAppliedAngle = nextAngle;
            Serial.printf("Servo -> Angle: %d\n", lastAppliedAngle);
        }
    }
}

#include <Arduino.h>
#include <PubSubClient.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <esp_camera.h>
#include <img_converters.h>
#include <mbedtls/base64.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include "secrets.h"

#define RADAR_DEVICE_ID "radar_1"

constexpr char TOPIC_EVENT[] = "monitorx/" RADAR_DEVICE_ID "/event";
constexpr char TOPIC_CMD[] = "monitorx/" RADAR_DEVICE_ID "/cmd";
constexpr char TOPIC_PHOTO[] = "monitorx/" RADAR_DEVICE_ID "/photo";
constexpr char TOPIC_CAM_LIVE[] = "monitorx/" RADAR_DEVICE_ID "/cam_live";

// Standard ESP32-S3-WROOM-1 CAM (Freenove / ESP32-S3-EYE OV2640/OV3660) pinout
constexpr int CAM_PIN_PWDN = -1;
constexpr int CAM_PIN_RESET = -1;
constexpr int CAM_PIN_XCLK = 15;
constexpr int CAM_PIN_SIOD = 4;
constexpr int CAM_PIN_SIOC = 5;
constexpr int CAM_PIN_Y9 = 16;
constexpr int CAM_PIN_Y8 = 17;
constexpr int CAM_PIN_Y7 = 18;
constexpr int CAM_PIN_Y6 = 12;
constexpr int CAM_PIN_Y5 = 10;
constexpr int CAM_PIN_Y4 = 8;
constexpr int CAM_PIN_Y3 = 9;
constexpr int CAM_PIN_Y2 = 11;
constexpr int CAM_PIN_VSYNC = 6;
constexpr int CAM_PIN_HREF = 7;
constexpr int CAM_PIN_PCLK = 13;

constexpr unsigned long WIFI_RETRY_MS = 15000;
constexpr unsigned long MQTT_RETRY_MS = 5000;
constexpr unsigned long CAPTURE_COOLDOWN_MS = 8000;
constexpr unsigned long CAM_STREAM_LEASE_MS = 25000;
constexpr unsigned long LIVE_CAM_INTERVAL_MS = 125; // Up to ~6-8 FPS while Live tab is open
constexpr unsigned long STATUS_LOG_MS = 5000;
constexpr uint16_t MQTT_PACKET_BUF_BYTES = 65535; // Max PubSubClient uint16_t buffer (~48.8 KB JPEG base64)

WiFiClientSecure tlsClient;
PubSubClient mqttClient(tlsClient);

bool cameraReady = false;
bool hardwareJpeg = true;
int lastKnownCount = 0;

struct CaptureRequest {
    bool pending;
    char event[24];
    int targetCount;
    int xMm;
    int yMm;
    uint16_t distMm;
    float angleDeg;
};

CaptureRequest pendingCapture{};
unsigned long lastCaptureMs = 0;
unsigned long camStreamActiveUntilMs = 0;
unsigned long lastLiveCamMs = 0;
unsigned long lastWifiAttempt = 0;
unsigned long lastMqttAttempt = 0;
unsigned long lastStatusLogMs = 0;
unsigned long photosSent = 0;
framesize_t activeFrameSize = FRAMESIZE_VGA;

bool isCamStreamActive(unsigned long now) {
    return camStreamActiveUntilMs != 0 && static_cast<long>(camStreamActiveUntilMs - now) > 0;
}

void ensureFrameSize(framesize_t targetSize) {
    if (!cameraReady || !hardwareJpeg || activeFrameSize == targetSize) {
        return;
    }
    sensor_t *s = esp_camera_sensor_get();
    if (s && s->set_framesize(s, targetSize) == 0) {
        activeFrameSize = targetSize;
    }
}

unsigned long currentEpochSec() {
    time_t nowSec = time(nullptr);
    return (nowSec > 1700000000) ? static_cast<unsigned long>(nowSec) : 0UL;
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

bool initCamera() {
    camera_config_t config{};
    config.ledc_channel = LEDC_CHANNEL_0;
    config.ledc_timer = LEDC_TIMER_0;
    config.pin_d0 = CAM_PIN_Y2;
    config.pin_d1 = CAM_PIN_Y3;
    config.pin_d2 = CAM_PIN_Y4;
    config.pin_d3 = CAM_PIN_Y5;
    config.pin_d4 = CAM_PIN_Y6;
    config.pin_d5 = CAM_PIN_Y7;
    config.pin_d6 = CAM_PIN_Y8;
    config.pin_d7 = CAM_PIN_Y9;
    config.pin_xclk = CAM_PIN_XCLK;
    config.pin_pclk = CAM_PIN_PCLK;
    config.pin_vsync = CAM_PIN_VSYNC;
    config.pin_href = CAM_PIN_HREF;
    config.pin_sccb_sda = CAM_PIN_SIOD;
    config.pin_sccb_scl = CAM_PIN_SIOC;
    config.pin_pwdn = CAM_PIN_PWDN;
    config.pin_reset = CAM_PIN_RESET;
    config.xclk_freq_hz = 10000000;
    config.pixel_format = PIXFORMAT_JPEG;
    activeFrameSize = FRAMESIZE_VGA;
    config.frame_size = activeFrameSize;
    config.jpeg_quality = 10;
    config.fb_count = 2;
    config.grab_mode = CAMERA_GRAB_LATEST;
    config.fb_location = psramFound() ? CAMERA_FB_IN_PSRAM : CAMERA_FB_IN_DRAM;

    esp_err_t err = esp_camera_init(&config);
    if (err != ESP_OK) {
        Serial.printf("[Camera] HW JPEG init failed (0x%x); retrying RGB565 + SW JPEG...\n", err);
        hardwareJpeg = false;
        config.pixel_format = PIXFORMAT_RGB565;
        activeFrameSize = FRAMESIZE_QVGA;
        config.frame_size = activeFrameSize;
        config.fb_count = psramFound() ? 2 : 1;
        config.grab_mode = psramFound() ? CAMERA_GRAB_LATEST : CAMERA_GRAB_WHEN_EMPTY;
        config.fb_location = psramFound() ? CAMERA_FB_IN_PSRAM : CAMERA_FB_IN_DRAM;
        err = esp_camera_init(&config);
        if (err != ESP_OK) {
            Serial.printf("[Camera] Init failed: 0x%x (PSRAM=%s, size=%u)\n",
                          err,
                          psramFound() ? "YES" : "NO",
                          static_cast<unsigned>(ESP.getPsramSize()));
            return false;
        }
    } else {
        hardwareJpeg = true;
    }

    sensor_t *s = esp_camera_sensor_get();
    if (s) {
        if (s->id.PID == OV3660_PID) {
            s->set_vflip(s, 1);
            s->set_brightness(s, 1);
        }
        Serial.printf("[Camera] Sensor PID=0x%04X ready (%s, 10MHz XCLK, PSRAM=%u bytes)\n",
                      s->id.PID,
                      hardwareJpeg ? "HW JPEG" : "RGB565->SW JPEG",
                      static_cast<unsigned>(ESP.getPsramSize()));
    }
    return true;
}

void captureAndPublishToTopic(
    const char *topic,
    bool retainMsg,
    bool discardStaleFrame,
    const CaptureRequest &req
) {
    if (!cameraReady) {
        Serial.println("[Camera] Capture skipped: camera not initialized");
        return;
    }
    if (!mqttClient.connected()) {
        Serial.println("[Camera] Capture skipped: MQTT disconnected");
        return;
    }

    if (discardStaleFrame) {
        camera_fb_t *warmFb = esp_camera_fb_get();
        if (warmFb) {
            esp_camera_fb_return(warmFb);
            delay(35);
        }
    }

    camera_fb_t *fb = esp_camera_fb_get();
    if (!fb || fb->len == 0) {
        Serial.println("[Camera] Frame capture failed");
        if (fb) {
            esp_camera_fb_return(fb);
        }
        return;
    }

    const uint8_t *jpgData = fb->buf;
    size_t jpgLen = fb->len;
    uint8_t *swJpgBuf = nullptr;
    uint16_t frameW = fb->width;
    uint16_t frameH = fb->height;

    if (fb->format != PIXFORMAT_JPEG) {
        uint8_t swQuality = retainMsg ? 82 : 62;
        if (!frame2jpg(fb, swQuality, &swJpgBuf, &jpgLen) || !swJpgBuf || jpgLen == 0) {
            Serial.println("[Camera] Software JPEG conversion failed");
            if (swJpgBuf) {
                free(swJpgBuf);
            }
            esp_camera_fb_return(fb);
            return;
        }
        jpgData = swJpgBuf;
        esp_camera_fb_return(fb);
        fb = nullptr;
    }

    size_t b64MaxLen = ((jpgLen + 2) / 3) * 4 + 4;
    size_t payloadMaxLen = b64MaxLen + 320;
    if (payloadMaxLen >= MQTT_PACKET_BUF_BYTES && hardwareJpeg) {
        Serial.printf("[Camera] VGA frame too large (%u B), retrying at lower quality/CIF...\n",
                      static_cast<unsigned>(jpgLen));
        esp_camera_fb_return(fb);
        fb = nullptr;

        sensor_t *s = esp_camera_sensor_get();
        if (s) {
            s->set_quality(s, 18);
            s->set_framesize(s, FRAMESIZE_CIF);
            activeFrameSize = FRAMESIZE_CIF;
            delay(80);
            camera_fb_t *flushFb = esp_camera_fb_get();
            if (flushFb) {
                esp_camera_fb_return(flushFb);
            }
            fb = esp_camera_fb_get();
            s->set_quality(s, 10);
        }
        if (!fb || fb->len == 0) {
            Serial.println("[Camera] Retry capture failed");
            if (fb) {
                esp_camera_fb_return(fb);
            }
            return;
        }
        jpgData = fb->buf;
        jpgLen = fb->len;
        frameW = fb->width;
        frameH = fb->height;
        b64MaxLen = ((jpgLen + 2) / 3) * 4 + 4;
        payloadMaxLen = b64MaxLen + 320;
    }

    if (payloadMaxLen >= MQTT_PACKET_BUF_BYTES) {
        Serial.printf("[Camera] Frame too large (%u B JPEG) for MQTT buffer\n",
                      static_cast<unsigned>(jpgLen));
        if (swJpgBuf) {
            free(swJpgBuf);
        }
        if (fb) {
            esp_camera_fb_return(fb);
        }
        return;
    }

    char *payloadBuf = static_cast<char *>(malloc(payloadMaxLen));
    if (!payloadBuf) {
        Serial.println("[Camera] Out of memory allocating payload buffer");
        if (swJpgBuf) {
            free(swJpgBuf);
        }
        if (fb) {
            esp_camera_fb_return(fb);
        }
        return;
    }

    int hdrLen = snprintf(
        payloadBuf,
        payloadMaxLen,
        "{\"device_id\":\"%s\",\"event\":\"%s\",\"ts\":%lu,\"uptime_ms\":%lu,"
        "\"target_count\":%d,\"x_mm\":%d,\"y_mm\":%d,\"distance_mm\":%u,\"angle_deg\":%.1f,"
        "\"width\":%u,\"height\":%u,\"format\":\"jpeg\",\"image_b64\":\"",
        RADAR_DEVICE_ID,
        req.event,
        currentEpochSec(),
        millis(),
        req.targetCount,
        req.xMm,
        req.yMm,
        req.distMm,
        req.angleDeg,
        static_cast<unsigned>(frameW),
        static_cast<unsigned>(frameH)
    );

    if (hdrLen <= 0 || static_cast<size_t>(hdrLen) >= payloadMaxLen) {
        free(payloadBuf);
        if (swJpgBuf) {
            free(swJpgBuf);
        }
        if (fb) {
            esp_camera_fb_return(fb);
        }
        return;
    }

    size_t b64ActualLen = 0;
    int rc = mbedtls_base64_encode(
        reinterpret_cast<unsigned char *>(payloadBuf + hdrLen),
        payloadMaxLen - static_cast<size_t>(hdrLen) - 4,
        &b64ActualLen,
        jpgData,
        jpgLen
    );

    if (swJpgBuf) {
        free(swJpgBuf);
    }
    if (fb) {
        esp_camera_fb_return(fb);
    }

    if (rc != 0) {
        Serial.printf("[Camera] Base64 encode failed: %d\n", rc);
        free(payloadBuf);
        return;
    }

    size_t totalLen = static_cast<size_t>(hdrLen) + b64ActualLen;
    payloadBuf[totalLen++] = '"';
    payloadBuf[totalLen++] = '}';
    payloadBuf[totalLen] = '\0';

    bool published = mqttClient.publish(topic, reinterpret_cast<const uint8_t *>(payloadBuf), totalLen, retainMsg);
    free(payloadBuf);

    if (published && retainMsg) {
        photosSent++;
        Serial.printf("[Photo] Published %u B JPEG (%u B payload, event=%s)\n",
                      static_cast<unsigned>(jpgLen),
                      static_cast<unsigned>(totalLen),
                      req.event);
    } else if (!published) {
        Serial.printf("[Camera] MQTT publish failed (topic=%s len=%u)\n", topic, static_cast<unsigned>(totalLen));
    }
}

void onMqttMessage(char *topic, byte *payload, unsigned int length) {
    char msg[512];
    size_t copyLen = min<size_t>(length, sizeof(msg) - 1);
    memcpy(msg, payload, copyLen);
    msg[copyLen] = '\0';

    if (strcmp(topic, TOPIC_CMD) == 0) {
        unsigned long now = millis();
        if (strstr(msg, "\"cam_stop\"") != nullptr || strstr(msg, "\"cam_stream\":false") != nullptr) {
            camStreamActiveUntilMs = 0;
            Serial.println("[Live] Camera live stream stopped by viewer");
            return;
        }
        if (strstr(msg, "\"cam_ping\"") != nullptr || strstr(msg, "\"cam_stream\":true") != nullptr) {
            bool wasStreaming = isCamStreamActive(now);
            camStreamActiveUntilMs = now + CAM_STREAM_LEASE_MS;
            if (!wasStreaming) {
                Serial.println("[Live] Viewer opened Live tab -> starting on-demand camera stream");
                lastLiveCamMs = 0;
            }
            return;
        }
        if (strstr(msg, "\"snap\"") != nullptr) {
            pendingCapture.pending = true;
            strncpy(pendingCapture.event, "manual", sizeof(pendingCapture.event) - 1);
            pendingCapture.event[sizeof(pendingCapture.event) - 1] = '\0';
            pendingCapture.targetCount = lastKnownCount;
            pendingCapture.xMm = 0;
            pendingCapture.yMm = 0;
            pendingCapture.distMm = 0;
            pendingCapture.angleDeg = 0.0f;
            Serial.println("[CMD] Manual photo snapshot requested");
        }
        return;
    }

    if (strcmp(topic, TOPIC_EVENT) != 0) {
        return;
    }

    char eventName[24] = "";
    if (!extractJsonString(msg, "event", eventName, sizeof(eventName))) {
        return;
    }

    if (strcmp(eventName, "cleared") == 0) {
        lastKnownCount = 0;
        return;
    }

    double countVal = 1.0, xVal = 0.0, yVal = 0.0, distVal = 0.0, angleVal = 0.0;
    extractJsonNumber(msg, "target_count", &countVal);
    extractJsonNumber(msg, "x_mm", &xVal);
    extractJsonNumber(msg, "y_mm", &yVal);
    extractJsonNumber(msg, "distance_mm", &distVal);
    extractJsonNumber(msg, "angle_deg", &angleVal);

    int count = static_cast<int>(countVal);
    bool isArrival = (strcmp(eventName, "entered") == 0) ||
                     (strcmp(eventName, "count_changed") == 0 && count > lastKnownCount);
    lastKnownCount = count;

    if (!isArrival) {
        return;
    }

    unsigned long now = millis();
    if (lastCaptureMs != 0 && (now - lastCaptureMs < CAPTURE_COOLDOWN_MS)) {
        Serial.printf("[Event] %s ignored (capture cooldown)\n", eventName);
        return;
    }

    pendingCapture.pending = true;
    strncpy(pendingCapture.event, eventName, sizeof(pendingCapture.event) - 1);
    pendingCapture.event[sizeof(pendingCapture.event) - 1] = '\0';
    pendingCapture.targetCount = count;
    pendingCapture.xMm = static_cast<int>(lround(xVal));
    pendingCapture.yMm = static_cast<int>(lround(yVal));
    pendingCapture.distMm = static_cast<uint16_t>(lround(distVal));
    pendingCapture.angleDeg = static_cast<float>(angleVal);
    Serial.printf("[Event] %s (count=%d, dist=%u mm) -> queued camera snapshot\n",
                  eventName, count, pendingCapture.distMm);
}

void ensureWifiAndMqtt(unsigned long now) {
    if (WiFi.status() != WL_CONNECTED) {
        if (lastWifiAttempt == 0 || (now - lastWifiAttempt >= WIFI_RETRY_MS)) {
            lastWifiAttempt = now;
            Serial.printf("[WiFi] Connecting to %s...\n", WIFI_SSID);
            WiFi.begin(WIFI_SSID, WIFI_PASS);
            WiFi.setSleep(false);
        }
        return;
    }

    if (!mqttClient.connected()) {
        if (lastMqttAttempt == 0 || (now - lastMqttAttempt >= MQTT_RETRY_MS)) {
            lastMqttAttempt = now;
            String clientId = String("monitorx-cam-") + String(random(0xffff), HEX);
            Serial.printf("[MQTT] Connecting to %s:%u...\n", MQTT_HOST, MQTT_PORT);
            if (mqttClient.connect(clientId.c_str(), MQTT_USER, MQTT_PASS)) {
                mqttClient.subscribe(TOPIC_EVENT);
                mqttClient.subscribe(TOPIC_CMD);
                Serial.printf("[MQTT] Subscribed to %s & %s\n", TOPIC_EVENT, TOPIC_CMD);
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

    cameraReady = initCamera();

    WiFi.mode(WIFI_STA);
    WiFi.begin(WIFI_SSID, WIFI_PASS);
    WiFi.setSleep(false);
    Serial.printf("[WiFi] Connecting to %s", WIFI_SSID);
    unsigned long start = millis();
    while (WiFi.status() != WL_CONNECTED && (millis() - start < 8000)) {
        delay(250);
        Serial.print(".");
    }
    Serial.println();
    if (WiFi.status() == WL_CONNECTED) {
        Serial.printf("[WiFi] Connected IP: %s\n", WiFi.localIP().toString().c_str());
        configTime(0, 0, "pool.ntp.org", "time.nist.gov");
    }

    tlsClient.setInsecure();
    mqttClient.setServer(MQTT_HOST, MQTT_PORT);
    mqttClient.setBufferSize(MQTT_PACKET_BUF_BYTES);
    mqttClient.setCallback(onMqttMessage);

    Serial.println("System Initialized: ESP32-S3-CAM Event Snapshot Publisher Active");
}

void loop() {
    unsigned long now = millis();
    ensureWifiAndMqtt(now);

    if (pendingCapture.pending) {
        CaptureRequest req = pendingCapture;
        pendingCapture.pending = false;
        lastCaptureMs = now;
        ensureFrameSize(FRAMESIZE_VGA);
        captureAndPublishToTopic(TOPIC_PHOTO, true, true, req);
    } else if (isCamStreamActive(now) && mqttClient.connected() &&
               (lastLiveCamMs == 0 || (now - lastLiveCamMs >= LIVE_CAM_INTERVAL_MS))) {
        lastLiveCamMs = now;
        ensureFrameSize(FRAMESIZE_QVGA); // 320x240 keeps ~2 FPS crisp & light on bandwidth
        CaptureRequest liveReq{false, "live", lastKnownCount, 0, 0, 0, 0.0f};
        captureAndPublishToTopic(TOPIC_CAM_LIVE, false, false, liveReq);
    }

    if (now - lastStatusLogMs >= STATUS_LOG_MS) {
        lastStatusLogMs = now;
        Serial.printf(
            "[Status] Camera=%s WiFi=%s MQTT=%s Live=%s PhotosSent=%lu\n",
            cameraReady ? "OK" : "ERR",
            WiFi.status() == WL_CONNECTED ? "OK" : "DOWN",
            mqttClient.connected() ? "OK" : "DOWN",
            isCamStreamActive(now) ? "ON" : "IDLE",
            photosSent
        );
    }

    delay(isCamStreamActive(now) ? 2 : 15);
}

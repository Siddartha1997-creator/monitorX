#include <Arduino.h>
#include <HTTPClient.h>
#include <LittleFS.h>
#include <PubSubClient.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <WiFiUdp.h>
#include <math.h>
#include <time.h>
#include "secrets.h"

#define DEVICE_ID "radar_1"
constexpr int MAX_RADAR_TARGETS = 3;

WiFiClientSecure tlsClient;
PubSubClient mqttClient(tlsClient);
WiFiUDP localUdp;

struct RawRadarTarget {
    bool ok;
    int x;
    int y;
    int speed;
    uint16_t resolution;
};

RawRadarTarget radarSlots[MAX_RADAR_TARGETS]{};
uint8_t radarBuf[30];

// MQTT topics
constexpr char TOPIC_CMD[] = "monitorx/" DEVICE_ID "/cmd";
constexpr char TOPIC_TELEMETRY[] = "monitorx/" DEVICE_ID "/telemetry";
constexpr char TOPIC_HISTORY[] = "monitorx/" DEVICE_ID "/history";
constexpr char TOPIC_EVENT[] = "monitorx/" DEVICE_ID "/event";

// Pin configuration (Classic ESP32: RX2 = GPIO 16, TX2 = GPIO 17)
constexpr int RADAR_RX_PIN = 16;
constexpr int RADAR_TX_PIN = 17;

// Radar tracking & axis settings
constexpr int MIN_X_MM = -3000;
constexpr int MAX_X_MM = 3000;
constexpr int DEADBAND_MM = 40;
constexpr bool INVERT_X_AXIS = false; // Set true if module is upside down

// Timing & lease intervals
constexpr unsigned long WIFI_RETRY_MS = 15000;
constexpr unsigned long MQTT_RETRY_MS = 5000;
constexpr unsigned long STREAM_LEASE_MS = 45000;
constexpr unsigned long LIVE_PUBLISH_MS = 600;
constexpr unsigned long MISSING_CONFIRM_MS = 2500;
constexpr unsigned long FLASH_FLUSH_MS = 60000;
constexpr unsigned long SUMMARY_INTERVAL_MS = 60000;
constexpr float ANGLE_CHANGE_THRESHOLD_DEG = 15.0f;
constexpr int COUNT_DEBOUNCE_READS = 2;
constexpr unsigned long EVENT_NOTIFY_COOLDOWN_MS = 8000;
constexpr unsigned long PUSH_NOTIFY_COOLDOWN_MS = 15000;
constexpr uint16_t NOTIFY_MAX_DIST_MM = 2000; // Notify only when a person is < 2 meters away
constexpr uint16_t LOCAL_TRACK_PORT = 4210;
constexpr unsigned long LOCAL_TRACK_MS = 250;

// 24h local log settings on LittleFS
constexpr char LOG_FILE_PATH[] = "/radar_24h.jsonl";
constexpr char LOG_TMP_PATH[] = "/radar_24h.tmp";
constexpr size_t RAM_LOG_CAP = 16;
constexpr size_t MAX_LOG_BYTES = 200 * 1024;
constexpr unsigned long RETENTION_SEC = 86400;

struct TargetSample {
    int targetIndex;
    int xMm;
    int yMm;
    int speedCms;
    uint16_t distMm;
    uint16_t resMm;
    float angleDeg;
};

struct HistoryEntry {
    unsigned long tsEpoch;
    unsigned long uptimeMs;
    bool valid;
    int count;
    int xMm;
    int yMm;
    uint16_t distMm;
    float angleDeg;
};

TargetSample validTargets[MAX_RADAR_TARGETS]{};
HistoryEntry ramLogBuffer[RAM_LOG_CAP]{};
size_t ramLogCount = 0;

bool fsReady = false;
int lastStableX = 0;
bool hasStableX = false;

bool hasLoggedState = false;
bool lastLoggedValid = false;
int lastLoggedCount = -1;
int pendingCount = -1;
int pendingCountStreak = 0;
float lastLoggedAngles[MAX_RADAR_TARGETS] = {0.0f, 0.0f, 0.0f};
unsigned long noTargetSinceMs = 0;

unsigned long streamActiveUntilMs = 0;
bool pendingHistorySync = false;

unsigned long lastWifiAttempt = 0;
unsigned long lastMqttAttempt = 0;
unsigned long lastLivePublish = 0;
unsigned long lastFlashFlush = 0;
unsigned long lastSummaryLog = 0;
unsigned long lastNoTargetPrint = 0;
unsigned long lastTargetPrint = 0;
unsigned long lastEventNotifyMs = 0;
unsigned long lastWebPushMs = 0;
bool hasNotifiedClose = false;
int lastCloseCount = 0;
unsigned long noCloseSinceMs = 0;
unsigned long lastLocalTrackMs = 0;
float lastLocalTrackAngle = 0.0f;
bool hasLocalTrackAngle = false;
IPAddress servoPeerIp;
bool hasServoPeer = false;
unsigned long lastServoPeerSeenMs = 0;
unsigned long lastMqttMoveEventMs = 0;
float lastMqttMoveAngle = 0.0f;
bool hasMqttMoveAngle = false;

// LD2450 sign-magnitude 16-bit value: top bit set = positive, cleared = negative
static int16_t sval(uint8_t lo, uint8_t hi) {
    int16_t v = static_cast<int16_t>(((hi & 0x7F) << 8) | lo);
    return (hi & 0x80) ? v : static_cast<int16_t>(-v);
}

void readRadar() {
    while (Serial2.available() >= 30) {
        if (Serial2.read() != 0xAA) {
            continue;
        }
        if (Serial2.peek() != 0xFF) {
            continue;
        }
        radarBuf[0] = 0xAA;
        Serial2.readBytes(radarBuf + 1, 29);
        if (radarBuf[1] != 0xFF || radarBuf[2] != 0x03 || radarBuf[3] != 0x00 || radarBuf[28] != 0x55 || radarBuf[29] != 0xCC) {
            continue;
        }
        for (int i = 0; i < MAX_RADAR_TARGETS; i++) {
            uint8_t *p = radarBuf + 4 + i * 8;
            radarSlots[i].x = sval(p[0], p[1]);
            radarSlots[i].y = sval(p[2], p[3]);
            radarSlots[i].speed = sval(p[4], p[5]);
            radarSlots[i].resolution = static_cast<uint16_t>(p[6] | (p[7] << 8));
            radarSlots[i].ok = !(p[0] == 0 && p[1] == 0 && p[2] == 0 && p[3] == 0 && p[6] == 0 && p[7] == 0);
        }
    }
}

unsigned long currentEpochSec() {
    time_t nowSec = time(nullptr);
    return (nowSec > 1700000000) ? static_cast<unsigned long>(nowSec) : 0UL;
}

bool isStreamActive(unsigned long now) {
    return streamActiveUntilMs != 0 && static_cast<long>(streamActiveUntilMs - now) > 0;
}

void queueLocalLog(const HistoryEntry &entry) {
    if (ramLogCount < RAM_LOG_CAP) {
        ramLogBuffer[ramLogCount++] = entry;
        return;
    }
    for (size_t i = 1; i < RAM_LOG_CAP; i++) {
        ramLogBuffer[i - 1] = ramLogBuffer[i];
    }
    ramLogBuffer[RAM_LOG_CAP - 1] = entry;
}

void compactLogIfNeeded() {
    if (!fsReady || !LittleFS.exists(LOG_FILE_PATH)) {
        return;
    }
    File f = LittleFS.open(LOG_FILE_PATH, "r");
    if (!f) {
        return;
    }
    size_t fileSize = f.size();
    if (fileSize <= MAX_LOG_BYTES) {
        f.close();
        return;
    }

    // Keep the newest half of the file to preserve recent 24h entries safely
    f.seek(fileSize / 2);
    f.readStringUntil('\n'); // Align to next full line

    File tmp = LittleFS.open(LOG_TMP_PATH, "w");
    if (tmp) {
        while (f.available()) {
            String line = f.readStringUntil('\n');
            line.trim();
            if (line.length() > 0) {
                tmp.println(line);
            }
        }
        tmp.close();
        f.close();
        LittleFS.remove(LOG_FILE_PATH);
        LittleFS.rename(LOG_TMP_PATH, LOG_FILE_PATH);
    } else {
        f.close();
    }
}

void flushRamLogToFlash() {
    if (!fsReady || ramLogCount == 0) {
        return;
    }
    File f = LittleFS.open(LOG_FILE_PATH, "a");
    if (!f) {
        return;
    }
    char line[160];
    for (size_t i = 0; i < ramLogCount; i++) {
        const HistoryEntry &e = ramLogBuffer[i];
        int n = snprintf(
            line,
            sizeof(line),
            "{\"ts\":%lu,\"u\":%lu,\"v\":%s,\"c\":%d,\"x\":%d,\"y\":%d,\"d\":%u,\"a\":%.1f}",
            e.tsEpoch,
            e.uptimeMs,
            e.valid ? "true" : "false",
            e.count,
            e.xMm,
            e.yMm,
            e.distMm,
            e.angleDeg
        );
        if (n > 0 && static_cast<size_t>(n) < sizeof(line)) {
            f.println(line);
        }
    }
    f.close();
    ramLogCount = 0;
    compactLogIfNeeded();
}

void publishHistorySync() {
    if (!mqttClient.connected()) {
        return;
    }
    flushRamLogToFlash();

    static char chunkBuf[1750];
    size_t pos = 0;
    auto startChunk = [&]() {
        pos = static_cast<size_t>(snprintf(chunkBuf, sizeof(chunkBuf), "{\"device_id\":\"%s\",\"entries\":[", DEVICE_ID));
    };

    int entryCountInChunk = 0;
    unsigned long nowEpoch = currentEpochSec();
    startChunk();

    auto appendLine = [&](const String &line) {
        if (line.length() + 4 >= sizeof(chunkBuf)) {
            return;
        }
        if (pos + line.length() + 16 >= sizeof(chunkBuf)) {
            snprintf(chunkBuf + pos, sizeof(chunkBuf) - pos, "]}");
            mqttClient.publish(TOPIC_HISTORY, chunkBuf);
            startChunk();
            entryCountInChunk = 0;
        }
        if (entryCountInChunk > 0) {
            chunkBuf[pos++] = ',';
        }
        memcpy(chunkBuf + pos, line.c_str(), line.length());
        pos += line.length();
        chunkBuf[pos] = '\0';
        entryCountInChunk++;
    };

    if (fsReady && LittleFS.exists(LOG_FILE_PATH)) {
        File f = LittleFS.open(LOG_FILE_PATH, "r");
        if (f) {
            // Skip older portion if file is large so sync stays fast (< ~250 lines)
            if (f.size() > 28000) {
                f.seek(f.size() - 28000);
                f.readStringUntil('\n');
            }
            while (f.available()) {
                String line = f.readStringUntil('\n');
                line.trim();
                if (!line.startsWith("{")) {
                    continue;
                }
                if (nowEpoch > RETENTION_SEC) {
                    int tsIdx = line.indexOf("\"ts\":");
                    if (tsIdx >= 0) {
                        unsigned long lineTs = static_cast<unsigned long>(strtoul(line.c_str() + tsIdx + 5, nullptr, 10));
                        if (lineTs > 1700000000 && (nowEpoch - lineTs > RETENTION_SEC)) {
                            continue;
                        }
                    }
                }
                appendLine(line);
            }
            f.close();
        }
    }

    if (entryCountInChunk > 0) {
        snprintf(chunkBuf + pos, sizeof(chunkBuf) - pos, "]}");
        mqttClient.publish(TOPIC_HISTORY, chunkBuf);
    } else {
        mqttClient.publish(TOPIC_HISTORY, "{\"device_id\":\"" DEVICE_ID "\",\"entries\":[]}");
    }
    Serial.println("[History] Synced 24h local log to MQTT");
}

void publishLiveTelemetry(bool valid, int targetCount) {
    if (!mqttClient.connected()) {
        return;
    }

    static char framesJson[768];
    if (valid && targetCount > 0) {
        size_t pos = 0;
        framesJson[pos++] = '[';
        unsigned long ts = millis();
        for (int i = 0; i < targetCount; i++) {
            int n = snprintf(
                framesJson + pos,
                sizeof(framesJson) - pos,
                "%s{\\\"t\\\":%lu,\\\"i\\\":%d,\\\"v\\\":true,\\\"x\\\":%d,\\\"y\\\":%d,\\\"d\\\":%u,\\\"a\\\":%.1f}",
                (i > 0) ? "," : "",
                ts,
                validTargets[i].targetIndex,
                validTargets[i].xMm,
                validTargets[i].yMm,
                validTargets[i].distMm,
                validTargets[i].angleDeg
            );
            if (n <= 0 || pos + static_cast<size_t>(n) >= sizeof(framesJson) - 2) {
                break;
            }
            pos += static_cast<size_t>(n);
        }
        framesJson[pos++] = ']';
        framesJson[pos] = '\0';
    } else {
        snprintf(framesJson, sizeof(framesJson), "[]");
    }

    const TargetSample primary = (valid && targetCount > 0)
        ? validTargets[0]
        : TargetSample{0, 0, 0, 0, 0, 0, 0.0f};

    static char payload[1280];
    int len = snprintf(
        payload,
        sizeof(payload),
        "{\"device_id\":\"%s\",\"ts\":%lu,\"uptime_ms\":%lu,\"wifi_rssi\":%d,"
        "\"target_count\":%d,\"target_index\":%d,\"target_valid\":%s,"
        "\"x_mm\":%d,\"y_mm\":%d,\"speed_cms\":%d,\"distance_mm\":%u,"
        "\"resolution_mm\":%u,\"stable_x_mm\":%d,\"frames\":\"%s\"}",
        DEVICE_ID,
        currentEpochSec(),
        millis(),
        static_cast<int>(WiFi.RSSI()),
        targetCount,
        primary.targetIndex,
        valid ? "true" : "false",
        primary.xMm,
        primary.yMm,
        primary.speedCms,
        primary.distMm,
        primary.resMm,
        lastStableX,
        framesJson
    );

    if (len > 0 && static_cast<size_t>(len) < sizeof(payload)) {
        mqttClient.publish(TOPIC_TELEMETRY, payload);
    }
}

void publishPresenceEvent(const char *eventType, int targetCount, const TargetSample *primary) {
    if (!mqttClient.connected()) {
        return;
    }
    int x = primary ? primary->xMm : 0;
    int y = primary ? primary->yMm : 0;
    uint16_t dist = primary ? primary->distMm : 0;
    float angle = primary ? primary->angleDeg : 0.0f;
    int speed = primary ? primary->speedCms : 0;

    char payload[256];
    int len = snprintf(
        payload,
        sizeof(payload),
        "{\"device_id\":\"%s\",\"event\":\"%s\",\"ts\":%lu,\"uptime_ms\":%lu,"
        "\"target_count\":%d,\"x_mm\":%d,\"y_mm\":%d,\"distance_mm\":%u,\"angle_deg\":%.1f,\"speed_cms\":%d}",
        DEVICE_ID,
        eventType,
        currentEpochSec(),
        millis(),
        targetCount,
        x,
        y,
        dist,
        angle,
        speed
    );
    if (len > 0 && static_cast<size_t>(len) < sizeof(payload)) {
        mqttClient.publish(TOPIC_EVENT, payload);
        Serial.printf("[Event] %s (count=%d, dist=%u mm)\n", eventType, targetCount, dist);
    }
}

void triggerWebPush(const char *eventType, int targetCount, const TargetSample *primary) {
    if (WiFi.status() != WL_CONNECTED || INGEST_URL[0] == '\0' || DEVICE_SECRET[0] == '\0') {
        Serial.println("[Push] skipped: WiFi disconnected or INGEST_URL/DEVICE_SECRET missing");
        return;
    }
    String base = String(INGEST_URL);
    base.trim();
    while (base.endsWith("/")) {
        base.remove(base.length() - 1);
    }
    if (base.endsWith("/rows")) {
        base.remove(base.length() - 5);
    } else if (base.endsWith("/ingest")) {
        base.remove(base.length() - 7);
    }
    String pushUrl = base + "/push/send";

    int x = primary ? primary->xMm : 0;
    int y = primary ? primary->yMm : 0;
    uint16_t dist = primary ? primary->distMm : 0;
    char body[224];
    int len = snprintf(
        body,
        sizeof(body),
        "{\"device_id\":\"%s\",\"event\":\"%s\",\"target_count\":%d,\"x_mm\":%d,\"y_mm\":%d,\"distance_mm\":%u}",
        DEVICE_ID,
        eventType,
        targetCount,
        x,
        y,
        dist
    );
    if (len <= 0 || static_cast<size_t>(len) >= sizeof(body)) {
        return;
    }

    // Classic ESP32 cannot reliably hold two concurrent mbedTLS sessions (~50 KB each)
    if (ESP.getFreeHeap() < 75000 && mqttClient.connected()) {
        mqttClient.loop();
        mqttClient.disconnect();
        tlsClient.stop();
        lastMqttAttempt = 0;
        delay(20);
    }

    WiFiClientSecure pushTls;
    pushTls.setInsecure();
    HTTPClient http;
    http.setReuse(false);
    http.setTimeout(10000);
    if (!http.begin(pushTls, pushUrl)) {
        Serial.printf("[Push] http.begin failed (heap=%u)\n", ESP.getFreeHeap());
        pushTls.stop();
        return;
    }
    http.addHeader("Content-Type", "application/json");
    http.addHeader("x-device-secret", DEVICE_SECRET);
    int code = http.POST(reinterpret_cast<uint8_t *>(body), static_cast<size_t>(len));
    String resp = (code > 0) ? http.getString() : http.errorToString(code);
    Serial.printf("[Push] %s -> HTTP %d (%s) [heap=%u]\n",
                  eventType, code, resp.c_str(), ESP.getFreeHeap());
    http.end();
    pushTls.stop();
}

void broadcastLocalTrack(const char *eventType, int targetCount, const TargetSample *primary) {
    if (WiFi.status() != WL_CONNECTED) {
        return;
    }
    uint32_t ip = static_cast<uint32_t>(WiFi.localIP());
    uint32_t mask = static_cast<uint32_t>(WiFi.subnetMask());
    if (ip == 0 || mask == 0) {
        return;
    }
    IPAddress bcast(ip | ~mask);

    int x = primary ? primary->xMm : 0;
    int y = primary ? primary->yMm : 0;
    uint16_t dist = primary ? primary->distMm : 0;
    float angle = primary ? primary->angleDeg : 0.0f;
    int speed = primary ? primary->speedCms : 0;

    char packet[224];
    int len = snprintf(
        packet,
        sizeof(packet),
        "{\"device_id\":\"%s\",\"event\":\"%s\",\"target_count\":%d,"
        "\"x_mm\":%d,\"y_mm\":%d,\"distance_mm\":%u,\"angle_deg\":%.1f,\"speed_cms\":%d}",
        DEVICE_ID,
        eventType,
        targetCount,
        x,
        y,
        dist,
        angle,
        speed
    );
    if (len <= 0 || static_cast<size_t>(len) >= sizeof(packet)) {
        return;
    }
    if (localUdp.beginPacket(bcast, LOCAL_TRACK_PORT)) {
        localUdp.write(reinterpret_cast<const uint8_t *>(packet), static_cast<size_t>(len));
        localUdp.endPacket();
    }
    if (hasServoPeer && (millis() - lastServoPeerSeenMs < 30000) &&
        localUdp.beginPacket(servoPeerIp, LOCAL_TRACK_PORT)) {
        localUdp.write(reinterpret_cast<const uint8_t *>(packet), static_cast<size_t>(len));
        localUdp.endPacket();
    }
}

void pollServoUdpHandshake(unsigned long now) {
    int packetSize = localUdp.parsePacket();
    while (packetSize > 0) {
        char buf[128];
        int len = localUdp.read(buf, sizeof(buf) - 1);
        if (len > 0) {
            buf[len] = '\0';
            if (strstr(buf, "\"servo_hello\"") != nullptr) {
                IPAddress remote = localUdp.remoteIP();
                if (!hasServoPeer || servoPeerIp != remote) {
                    Serial.printf("[UDP] Discovered servo peer at %s\n", remote.toString().c_str());
                }
                servoPeerIp = remote;
                hasServoPeer = true;
                lastServoPeerSeenMs = now;
            }
        }
        packetSize = localUdp.parsePacket();
    }
    if (hasServoPeer && (now - lastServoPeerSeenMs >= 30000)) {
        hasServoPeer = false;
    }
}

void onMqttMessage(char *topic, byte *payload, unsigned int length) {
    if (strcmp(topic, TOPIC_CMD) != 0) {
        return;
    }
    char msg[192];
    size_t copyLen = min<size_t>(length, sizeof(msg) - 1);
    memcpy(msg, payload, copyLen);
    msg[copyLen] = '\0';

    unsigned long now = millis();
    if (strstr(msg, "\"stop\"") != nullptr || strstr(msg, "\"stream\":false") != nullptr) {
        streamActiveUntilMs = 0;
        Serial.println("[MQTT] Stream lease stopped by viewer");
        return;
    }

    if (strstr(msg, "\"clear_history\"") != nullptr) {
        ramLogCount = 0;
        if (fsReady && LittleFS.exists(LOG_FILE_PATH)) {
            LittleFS.remove(LOG_FILE_PATH);
        }
        Serial.println("[History] Cleared local 24h log");
        return;
    }

    if (strstr(msg, "\"ping\"") != nullptr || strstr(msg, "\"stream\":true") != nullptr) {
        bool wasStreaming = isStreamActive(now);
        streamActiveUntilMs = now + STREAM_LEASE_MS;
        if (!wasStreaming) {
            Serial.println("[MQTT] Viewer active -> starting on-demand telemetry stream");
            pendingHistorySync = true;
        }
    }

    if (strstr(msg, "\"sync_history\"") != nullptr) {
        pendingHistorySync = true;
    }
}

void ensureWifiAndMqtt(unsigned long now) {
    static bool mainUdpStarted = false;
    if (WiFi.status() != WL_CONNECTED) {
        mainUdpStarted = false;
        if (lastWifiAttempt == 0 || (now - lastWifiAttempt >= WIFI_RETRY_MS)) {
            lastWifiAttempt = now;
            Serial.printf("[WiFi] Connecting to %s...\n", WIFI_SSID);
            WiFi.begin(WIFI_SSID, WIFI_PASS);
            WiFi.setSleep(false);
        }
        return;
    }

    if (!mainUdpStarted) {
        mainUdpStarted = localUdp.begin(LOCAL_TRACK_PORT);
    }

    if (!mqttClient.connected()) {
        if (lastMqttAttempt == 0 || (now - lastMqttAttempt >= MQTT_RETRY_MS)) {
            lastMqttAttempt = now;
            String clientId = String("monitorx-") + DEVICE_ID + "-" + String(random(0xffff), HEX);
            Serial.printf("[MQTT] Connecting to %s:%u...\n", MQTT_HOST, MQTT_PORT);
            if (mqttClient.connect(clientId.c_str(), MQTT_USER, MQTT_PASS)) {
                mqttClient.subscribe(TOPIC_CMD);
                Serial.printf("[MQTT] Connected & subscribed to %s\n", TOPIC_CMD);
            } else {
                Serial.printf("[MQTT] Connect failed, rc=%d\n", mqttClient.state());
            }
        }
        return;
    }

    mqttClient.loop();
}

void enableLD2450MultiTarget() {
    static const uint8_t CMD_ENABLE_CFG[] = {0xFD, 0xFC, 0xFB, 0xFA, 0x04, 0x00, 0xFF, 0x00, 0x01, 0x00, 0x04, 0x03, 0x02, 0x01};
    static const uint8_t CMD_MULTI_TARGET[] = {0xFD, 0xFC, 0xFB, 0xFA, 0x02, 0x00, 0x90, 0x00, 0x04, 0x03, 0x02, 0x01};
    static const uint8_t CMD_END_CFG[] = {0xFD, 0xFC, 0xFB, 0xFA, 0x02, 0x00, 0xFE, 0x00, 0x04, 0x03, 0x02, 0x01};

    Serial2.write(CMD_ENABLE_CFG, sizeof(CMD_ENABLE_CFG));
    delay(50);
    Serial2.write(CMD_MULTI_TARGET, sizeof(CMD_MULTI_TARGET));
    delay(50);
    Serial2.write(CMD_END_CFG, sizeof(CMD_END_CFG));
    delay(50);
    while (Serial2.available()) {
        Serial2.read();
    }
}

void setup() {
    Serial.begin(115200);
    delay(200);

    fsReady = LittleFS.begin(true);
    Serial.printf("[Storage] LittleFS %s\n", fsReady ? "mounted" : "mount failed");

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
        localUdp.begin(LOCAL_TRACK_PORT);
    }

    tlsClient.setInsecure(); // HiveMQ Cloud TLS without embedding expiring CA bundle
    mqttClient.setServer(MQTT_HOST, MQTT_PORT);
    mqttClient.setBufferSize(2048);
    mqttClient.setCallback(onMqttMessage);

    Serial2.setRxBufferSize(1024);
    Serial2.begin(256000, SERIAL_8N1, RADAR_RX_PIN, RADAR_TX_PIN);
    enableLD2450MultiTarget();

    Serial.println("System Initialized: HiveMQ On-Demand + 24h Local Log Active");
}

void loop() {
    unsigned long now = millis();
    ensureWifiAndMqtt(now);
    if (WiFi.status() == WL_CONNECTED) {
        pollServoUdpHandshake(now);
    }

    readRadar();
    int validCount = 0;

    for (int i = 0; i < MAX_RADAR_TARGETS; i++) {
        if (!radarSlots[i].ok) {
            continue;
        }

        int xMm = INVERT_X_AXIS ? -radarSlots[i].x : radarSlots[i].x;
        int yMm = radarSlots[i].y;
        int speedCms = radarSlots[i].speed;
        if (yMm <= 0 || yMm > 6000 || abs(xMm) > 6000) {
            continue;
        }

        uint16_t distMm = static_cast<uint16_t>(lroundf(hypotf(static_cast<float>(xMm), static_cast<float>(yMm))));
        float angleDeg = atan2f(static_cast<float>(xMm), static_cast<float>(yMm)) * (180.0f / PI);

        validTargets[validCount++] = TargetSample{
            i,
            xMm,
            yMm,
            speedCms,
            distMm,
            radarSlots[i].resolution,
            angleDeg
        };
    }

    // Local 24h event + 1-min summary logging (always active even with no MQTT viewer)
    if (validCount > 0) {
        noTargetSinceMs = 0;
        int targetX = constrain(validTargets[0].xMm, MIN_X_MM, MAX_X_MM);
        if (!hasStableX || abs(targetX - lastStableX) >= DEADBAND_MM) {
            lastStableX = targetX;
            hasStableX = true;
        }

        if (now - lastTargetPrint >= 1000) {
            lastTargetPrint = now;
            const TargetSample &p0 = validTargets[0];
            Serial.printf(
                "Detected (%d) -> T%d X: %d mm | Y: %d mm | Dist: %u mm | Angle: %.1f deg\n",
                validCount,
                p0.targetIndex,
                p0.xMm,
                p0.yMm,
                p0.distMm,
                p0.angleDeg
            );
        }

        if (validCount == pendingCount) {
            pendingCountStreak++;
        } else {
            pendingCount = validCount;
            pendingCountStreak = 1;
        }
        bool confirmedPresent = (pendingCountStreak >= COUNT_DEBOUNCE_READS);
        bool entered = confirmedPresent && (!hasLoggedState || !lastLoggedValid);
        bool countStableChanged = confirmedPresent && lastLoggedValid && (validCount != lastLoggedCount);
        bool notableChange = entered || countStableChanged;
        if (!notableChange && confirmedPresent) {
            for (int idx = 0; idx < validCount; idx++) {
                if (fabsf(validTargets[idx].angleDeg - lastLoggedAngles[idx]) >= ANGLE_CHANGE_THRESHOLD_DEG) {
                    notableChange = true;
                    break;
                }
            }
        }
        bool summaryDue = (now - lastSummaryLog >= SUMMARY_INTERVAL_MS);

        if (confirmedPresent && (notableChange || summaryDue)) {
            const TargetSample &p = validTargets[0];
            queueLocalLog(HistoryEntry{currentEpochSec(), now, true, validCount, p.xMm, p.yMm, p.distMm, p.angleDeg});
            hasLoggedState = true;
            lastLoggedValid = true;
            lastLoggedCount = validCount;
            for (int idx = 0; idx < validCount; idx++) {
                lastLoggedAngles[idx] = validTargets[idx].angleDeg;
            }
            lastSummaryLog = now;
        }

        if (confirmedPresent) {
            int closeCount = 0;
            const TargetSample *closestClose = nullptr;
            for (int idx = 0; idx < validCount; idx++) {
                if (validTargets[idx].distMm < NOTIFY_MAX_DIST_MM) {
                    closeCount++;
                    if (!closestClose || validTargets[idx].distMm < closestClose->distMm) {
                        closestClose = &validTargets[idx];
                    }
                }
            }

            if (closeCount > 0 && closestClose) {
                noCloseSinceMs = 0;
                bool closeEntered = !hasNotifiedClose;
                bool closeIncreased = hasNotifiedClose && (closeCount > lastCloseCount);

                if (closeEntered || closeIncreased) {
                    const char *evtName = closeEntered ? "entered" : "count_changed";
                    if (lastEventNotifyMs == 0 || (now - lastEventNotifyMs >= EVENT_NOTIFY_COOLDOWN_MS)) {
                        lastEventNotifyMs = now;
                        publishPresenceEvent(evtName, closeCount, closestClose);
                    }
                    if (lastWebPushMs == 0 || (now - lastWebPushMs >= PUSH_NOTIFY_COOLDOWN_MS)) {
                        lastWebPushMs = now;
                        triggerWebPush(evtName, closeCount, closestClose);
                    } else {
                        Serial.printf("[Push] skipped: cooldown (%lu ms left)\n",
                                      PUSH_NOTIFY_COOLDOWN_MS - (now - lastWebPushMs));
                    }
                }

                hasNotifiedClose = true;
                lastCloseCount = closeCount;
            } else {
                if (noCloseSinceMs == 0) {
                    noCloseSinceMs = now;
                }
                if (hasNotifiedClose && (now - noCloseSinceMs >= MISSING_CONFIRM_MS)) {
                    hasNotifiedClose = false;
                    lastCloseCount = 0;
                    publishPresenceEvent("cleared", 0, nullptr);
                }
            }
        }

        if (confirmedPresent) {
            const TargetSample &p = validTargets[0];
            bool angleMoved = !hasLocalTrackAngle || (fabsf(p.angleDeg - lastLocalTrackAngle) >= 4.0f);
            if (entered || (now - lastLocalTrackMs >= LOCAL_TRACK_MS) || angleMoved) {
                lastLocalTrackMs = now;
                lastLocalTrackAngle = p.angleDeg;
                hasLocalTrackAngle = true;
                broadcastLocalTrack("track", validCount, &p);
            }
            // Fallback over MQTT if LAN UDP servo peer hasn't been discovered (e.g. router blocks broadcast)
            bool peerActive = hasServoPeer && (now - lastServoPeerSeenMs < 30000);
            bool mqttMoveNeeded = !hasMqttMoveAngle || (fabsf(p.angleDeg - lastMqttMoveAngle) >= 10.0f);
            if (!peerActive && mqttMoveNeeded && (now - lastMqttMoveEventMs >= 2000)) {
                lastMqttMoveEventMs = now;
                lastMqttMoveAngle = p.angleDeg;
                hasMqttMoveAngle = true;
                publishPresenceEvent("moved", validCount, &p);
            }
        }
    } else {
        hasStableX = false;
        hasLocalTrackAngle = false;
        hasMqttMoveAngle = false;
        pendingCount = 0;
        pendingCountStreak = 0;
        if (noTargetSinceMs == 0) {
            noTargetSinceMs = now;
        }
        if (noCloseSinceMs == 0) {
            noCloseSinceMs = now;
        }
        if (now - lastNoTargetPrint >= 2000) {
            lastNoTargetPrint = now;
            Serial.println("Searching... No valid targets in range.");
        }
        if (hasNotifiedClose && (now - noCloseSinceMs >= MISSING_CONFIRM_MS)) {
            hasNotifiedClose = false;
            lastCloseCount = 0;
            publishPresenceEvent("cleared", 0, nullptr);
        }
        if (lastLoggedValid && (now - noTargetSinceMs >= MISSING_CONFIRM_MS)) {
            broadcastLocalTrack("cleared", 0, nullptr);
            queueLocalLog(HistoryEntry{currentEpochSec(), now, false, 0, 0, 0, 0, 0.0f});
            hasLoggedState = true;
            lastLoggedValid = false;
            lastLoggedCount = 0;
            lastSummaryLog = now;
        }
    }

    if (now - lastFlashFlush >= FLASH_FLUSH_MS) {
        lastFlashFlush = now;
        flushRamLogToFlash();
    }

    // On-demand MQTT streaming ONLY while a UI viewer lease is active
    if (pendingHistorySync && mqttClient.connected()) {
        pendingHistorySync = false;
        publishHistorySync();
        publishLiveTelemetry(validCount > 0, validCount);
        lastLivePublish = now;
    } else if (isStreamActive(now) && (now - lastLivePublish >= LIVE_PUBLISH_MS)) {
        lastLivePublish = now;
        publishLiveTelemetry(validCount > 0, validCount);
    }

    delay(20);
}

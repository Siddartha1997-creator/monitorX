import { Channel, Client, Query, Realtime, TablesDB } from "appwrite";
import mqtt from "mqtt";

export const DEFAULTS = {
  mode: "mqtt",
  mqttUrl: "wss://ed4fcc3b30ba434bbe2b0f5651a9641d.s1.eu.hivemq.cloud:8884/mqtt",
  mqttUser: "",
  mqttPass: "",
  mqttDeviceId: "radar_1",
  functionUrl: "https://monitorx.sgp.appwrite.run/rows",
  readSecret: "",
  appwriteEndpoint: "https://sgp.cloud.appwrite.io/v1",
  projectId: "6b14ff3e0017609d4a02",
  databaseId: "6b1501790037f8095c02",
  tableId: "6b1501dd001a9ac98983",
  deviceId: "",
  pollMs: 5000,
  staleSec: 75
};

const STORAGE_KEY = "monitorx_radar_cfg_v3";

export function loadConfig() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? { ...DEFAULTS, ...JSON.parse(raw) } : { ...DEFAULTS };
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveConfig(cfg) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(cfg));
}

export function clearConfig() {
  localStorage.removeItem(STORAGE_KEY);
  return { ...DEFAULTS };
}

export function parseFrames(rawFrames) {
  if (!rawFrames) return [];
  if (Array.isArray(rawFrames)) return rawFrames;
  if (typeof rawFrames === "string") {
    try {
      const parsed = JSON.parse(rawFrames);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

export function extractTargetFromRow(row) {
  const frames = parseFrames(row.frames);
  const lastValidFrame = [...frames]
    .reverse()
    .find((f) => f && f.v !== false && (f.x !== undefined || f.y !== undefined));

  const hasCoords =
    row.x_mm !== null &&
    row.x_mm !== undefined &&
    row.y_mm !== null &&
    row.y_mm !== undefined;

  const x = hasCoords ? Number(row.x_mm) : lastValidFrame ? Number(lastValidFrame.x ?? 0) : null;
  const y = hasCoords ? Number(row.y_mm) : lastValidFrame ? Number(lastValidFrame.y ?? 0) : null;

  let valid = false;
  if (row.target_valid === true) {
    valid = true;
  } else if (row.target_valid === false) {
    valid = false;
  } else if (x !== null && y !== null && y > 0) {
    valid = true;
  } else if (lastValidFrame) {
    valid = true;
  }

  const distMm =
    row.distance_mm !== null && row.distance_mm !== undefined
      ? Number(row.distance_mm)
      : x !== null && y !== null
        ? Math.hypot(x, y)
        : lastValidFrame?.d ?? 0;

  return {
    id: row.$id || row.id || "",
    createdAt: row.$updatedAt || row.$createdAt || row.recorded_at || new Date().toISOString(),
    deviceId: row.device_id || "radar_1",
    valid,
    targetIndex: row.target_index ?? 0,
    x: x ?? 0,
    y: y ?? 0,
    speed:
      row.speed_cms !== null && row.speed_cms !== undefined
        ? Number(row.speed_cms)
        : lastValidFrame?.s ?? 0,
    distanceMm: distMm,
    targetCount:
      row.target_count !== null && row.target_count !== undefined
        ? Number(row.target_count)
        : valid
          ? 1
          : 0,
    rssi: row.wifi_rssi !== null && row.wifi_rssi !== undefined ? Number(row.wifi_rssi) : null,
    frames
  };
}

function resolveDisplayY(x, y, distMm, angleDeg) {
  if (y > 0) return y;
  if (typeof angleDeg === "number" && Math.abs(angleDeg) > 0.5 && Math.abs(x) > 0) {
    const rad = (Math.abs(angleDeg) * Math.PI) / 180;
    const est = Math.round(Math.abs(x) / Math.tan(rad));
    if (est > 0 && est <= 6000) return est;
  }
  if (distMm > Math.abs(x) && distMm <= 8500) {
    return Math.round(Math.sqrt(distMm * distMm - x * x));
  }
  return 1500;
}

export function extractTargetsFromRow(row, isFresh) {
  const base = extractTargetFromRow(row);
  if (!base.valid) return [];

  const validFrames = base.frames.filter(
    (f) => f && f.v !== false && typeof f.x === "number" && typeof f.y === "number" && f.y >= 0
  );
  if (!validFrames.length) {
    return [{ ...base, y: resolveDisplayY(base.x, base.y, base.distanceMm), fresh: isFresh }];
  }

  const maxT = Math.max(...validFrames.map((f) => Number(f.t ?? 0)));
  const byIndex = new Map();
  for (const f of validFrames) {
    if (Math.abs(Number(f.t ?? 0) - maxT) <= 50) {
      const idx = Number(f.i ?? 0);
      const fx = Number(f.x);
      const fd = Number(f.d ?? Math.hypot(fx, Number(f.y)));
      const fy = resolveDisplayY(fx, Number(f.y), fd, typeof f.a === "number" ? f.a : undefined);
      byIndex.set(idx, {
        ...base,
        targetIndex: idx,
        x: fx,
        y: fy,
        speed: Number(f.s ?? base.speed),
        distanceMm: fd,
        fresh: isFresh
      });
    }
  }

  return byIndex.size
    ? Array.from(byIndex.values())
    : [{ ...base, y: resolveDisplayY(base.x, base.y, base.distanceMm), fresh: isFresh }];
}

export function buildTrailFromRows(rows) {
  const points = [];
  for (const row of rows.slice(0, 6)) {
    const frames = parseFrames(row.frames);
    if (frames.length) {
      for (const f of frames) {
        if (f && f.v !== false && typeof f.x === "number" && typeof f.y === "number" && f.y >= 0) {
          points.push({
            x: f.x,
            y: resolveDisplayY(f.x, f.y, Number(f.d ?? 0), typeof f.a === "number" ? f.a : undefined)
          });
        }
      }
    } else {
      const target = extractTargetFromRow(row);
      if (target.valid) {
        points.push({ x: target.x, y: resolveDisplayY(target.x, target.y, target.distanceMm) });
      }
    }
  }
  return points.slice(-40);
}

export function generateDemoRow() {
  const t = Date.now() / 1000;
  const x = Math.round(Math.sin(t * 0.7) * 1650);
  const y = Math.round(2300 + Math.cos(t * 0.45) * 1100);
  const dist = Math.hypot(x, y);

  const nowMs = Math.round(t * 1000);
  const demoFrames = [];
  for (let i = 10; i >= 1; i--) {
    const dt = t - i * 0.25;
    demoFrames.push({
      t: Math.round(dt * 1000),
      i: 0,
      v: true,
      x: Math.round(Math.sin(dt * 0.7) * 1650),
      y: Math.round(2300 + Math.cos(dt * 0.45) * 1100),
      s: Math.round(Math.cos(dt * 0.7) * 65)
    });
  }
  demoFrames.push({ t: nowMs, i: 0, v: true, x, y, s: Math.round(Math.cos(t * 0.7) * 65), d: Math.round(dist) });
  demoFrames.push({
    t: nowMs,
    i: 1,
    v: true,
    x: Math.round(-Math.cos(t * 0.5) * 1200),
    y: Math.round(3100 + Math.sin(t * 0.4) * 700),
    s: -20,
    d: 3200
  });

  return {
    $id: `demo-${Date.now()}`,
    $createdAt: new Date().toISOString(),
    device_id: "radar_demo",
    target_valid: true,
    target_count: 2,
    x_mm: x,
    y_mm: y,
    speed_cms: demoFrames[demoFrames.length - 2].s,
    distance_mm: dist,
    wifi_rssi: -49,
    frames: JSON.stringify(demoFrames)
  };
}

function buildAppwriteClient(cfg) {
  if (!cfg.appwriteEndpoint?.trim() || !cfg.projectId?.trim()) {
    throw new Error("Configure Appwrite endpoint & project ID in Settings > Advanced");
  }
  return new Client()
    .setEndpoint(cfg.appwriteEndpoint.trim().replace(/\/+$/, ""))
    .setProject(cfg.projectId.trim());
}

export async function fetchRadarRows(cfg) {
  if (cfg.mode === "appwrite") {
    if (!cfg.databaseId?.trim() || !cfg.tableId?.trim()) {
      throw new Error("Configure Appwrite database & table ID in Settings > Advanced");
    }
    const client = buildAppwriteClient(cfg);
    const tablesDB = new TablesDB(client);
    const queries = [Query.orderDesc("$updatedAt"), Query.limit(20)];
    if (cfg.deviceId.trim()) {
      queries.push(Query.equal("device_id", cfg.deviceId.trim()));
    }
    const res = await tablesDB.listRows({
      databaseId: cfg.databaseId.trim(),
      tableId: cfg.tableId.trim(),
      queries
    });
    return Array.isArray(res.rows) ? res.rows : [];
  }

  if (!cfg.functionUrl?.trim()) {
    throw new Error("Configure Function URL in Settings > Advanced");
  }
  const parsed = new URL(cfg.functionUrl.trim());
  parsed.searchParams.set("limit", "20");
  if (cfg.deviceId.trim()) {
    parsed.searchParams.set("device_id", cfg.deviceId.trim());
  }
  const headers = {};
  if (cfg.readSecret.trim()) {
    headers["x-read-secret"] = cfg.readSecret.trim();
  }

  const res = await fetch(parsed.toString(), { headers, cache: "no-store" });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || data.message || `HTTP ${res.status}`);
  }
  return Array.isArray(data.rows) ? data.rows : [];
}

export async function subscribeAppwriteRealtime(cfg, onRowEvent, onError) {
  let client;
  try {
    if (!cfg.databaseId?.trim() || !cfg.tableId?.trim()) {
      throw new Error("Configure Appwrite database & table ID in Settings > Advanced");
    }
    client = buildAppwriteClient(cfg);
  } catch (err) {
    onError?.(err);
    return async () => {};
  }
  const realtime = new Realtime(client);
  const channel = Channel.tablesdb(cfg.databaseId.trim()).table(cfg.tableId.trim()).row();

  try {
    const subscription = await realtime.subscribe(channel, (event) => {
      const payload = event?.payload;
      if (!payload || typeof payload !== "object") return;
      if (cfg.deviceId.trim() && payload.device_id !== cfg.deviceId.trim()) return;
      onRowEvent(payload);
    });
    return async () => {
      await subscription.unsubscribe().catch(() => {});
    };
  } catch (err) {
    onError?.(err);
    return async () => {};
  }
}

export function normalizeHistoryEntries(entries, deviceId) {
  return [...entries].reverse().map((entry, idx) => {
    const tsMs = entry.ts && entry.ts > 1700000000 ? entry.ts * 1000 : Date.now();
    return {
      $id: `hist-${entry.ts || 0}-${entry.u || idx}-${idx}`,
      $createdAt: new Date(tsMs).toISOString(),
      device_id: deviceId || "radar_1",
      target_valid: Boolean(entry.v),
      target_count: Number(entry.c ?? (entry.v ? 1 : 0)),
      x_mm: Number(entry.x ?? 0),
      y_mm: Number(entry.y ?? 0),
      distance_mm: Number(entry.d ?? 0),
      frames: entry.v
        ? JSON.stringify([{ t: entry.u || 0, i: 0, v: true, x: entry.x ?? 0, y: entry.y ?? 0, d: entry.d ?? 0, a: entry.a ?? 0 }])
        : "[]"
    };
  });
}

export function normalizePhotoMessage(parsed, fallbackDeviceId = "radar_1") {
  if (!parsed || typeof parsed.image_b64 !== "string" || !parsed.image_b64.length) {
    return null;
  }
  const tsMs = parsed.ts && parsed.ts > 1700000000 ? parsed.ts * 1000 : Date.now();
  const format = parsed.format === "png" ? "png" : "jpeg";
  return {
    id: `photo-${parsed.ts || 0}-${parsed.uptime_ms || 0}-${parsed.image_b64.length}`,
    createdAt: new Date(tsMs).toISOString(),
    deviceId: parsed.device_id || fallbackDeviceId,
    event: parsed.event || "entered",
    targetCount: Number(parsed.target_count ?? 1),
    xMm: Number(parsed.x_mm ?? 0),
    yMm: Number(parsed.y_mm ?? 0),
    distanceMm: Number(parsed.distance_mm ?? 0),
    angleDeg: Number(parsed.angle_deg ?? 0),
    width: Number(parsed.width ?? 0),
    height: Number(parsed.height ?? 0),
    dataUrl: `data:image/${format};base64,${parsed.image_b64}`
  };
}

const PHOTOS_STORAGE_KEY = "monitorx_photos_v1";

export function loadSavedPhotos() {
  try {
    const raw = localStorage.getItem(PHOTOS_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function savePhotos(photos) {
  let slice = photos.slice(0, 8);
  while (slice.length > 0) {
    try {
      localStorage.setItem(PHOTOS_STORAGE_KEY, JSON.stringify(slice));
      return;
    } catch {
      slice = slice.slice(0, slice.length - 1);
    }
  }
}

export function clearSavedPhotos() {
  try {
    localStorage.removeItem(PHOTOS_STORAGE_KEY);
  } catch {
    // Ignore storage failures
  }
}

export function connectHiveMqStream(cfg, { onTelemetry, onHistory, onEvent, onPhoto, onLiveFrame, onStatus, onError }) {
  if (!cfg.mqttUrl?.trim() || !cfg.mqttUser?.trim() || !cfg.mqttPass) {
    onError?.(
      new Error("Enter MQTT username, password & broker URL in Settings")
    );
    return { syncHistory: () => {}, snapPhoto: () => {}, setCamLive: () => {}, disconnect: () => {} };
  }

  const deviceId = (cfg.mqttDeviceId || "radar_1").trim();
  const topicCmd = `monitorx/${deviceId}/cmd`;
  const topicTelemetry = `monitorx/${deviceId}/telemetry`;
  const topicHistory = `monitorx/${deviceId}/history`;
  const topicEvent = `monitorx/${deviceId}/event`;
  const topicPhoto = `monitorx/${deviceId}/photo`;
  const topicCamLive = `monitorx/${deviceId}/cam_live`;
  let camLiveDesired = false;

  let wsUrl = cfg.mqttUrl.trim();
  if (!wsUrl.startsWith("wss://") && !wsUrl.startsWith("ws://")) {
    wsUrl = `wss://${wsUrl}`;
  }

  const client = mqtt.connect(wsUrl, {
    username: cfg.mqttUser.trim(),
    password: cfg.mqttPass,
    reconnectPeriod: 4000,
    connectTimeout: 8000,
    clean: true
  });

  const sendCmd = (payload) => {
    if (client.connected) {
      client.publish(topicCmd, JSON.stringify(payload));
    }
  };

  client.on("connect", () => {
    onStatus?.(true);
    client.subscribe([topicTelemetry, topicHistory, topicEvent, topicPhoto, topicCamLive], (err) => {
      if (err) {
        onError?.(err);
        return;
      }
      if (document.visibilityState === "visible") {
        sendCmd({ action: "ping", stream: true });
        if (camLiveDesired) {
          sendCmd({ action: "cam_ping", cam_stream: true });
        }
      }
    });
  });

  client.on("message", (topic, rawPayload) => {
    try {
      const parsed = JSON.parse(rawPayload.toString());
      if (topic === topicTelemetry) {
        const tsMs = parsed.ts && parsed.ts > 1700000000 ? parsed.ts * 1000 : Date.now();
        onTelemetry?.({
          ...parsed,
          $id: `mqtt-${parsed.uptime_ms || Date.now()}`,
          $createdAt: new Date(tsMs).toISOString()
        });
      } else if (topic === topicHistory && Array.isArray(parsed.entries)) {
        onHistory?.(normalizeHistoryEntries(parsed.entries, parsed.device_id || deviceId));
      } else if (topic === topicEvent) {
        onEvent?.(parsed);
      } else if (topic === topicPhoto) {
        const photo = normalizePhotoMessage(parsed, deviceId);
        if (photo) {
          onPhoto?.(photo);
        }
      } else if (topic === topicCamLive) {
        const frame = normalizePhotoMessage(parsed, deviceId);
        if (frame) {
          onLiveFrame?.(frame);
        }
      }
    } catch {
      // Ignore malformed JSON frames
    }
  });

  client.on("error", (err) => {
    onStatus?.(false);
    onError?.(err);
  });

  client.on("close", () => {
    onStatus?.(false);
  });

  const leaseTimer = setInterval(() => {
    if (document.visibilityState === "visible") {
      sendCmd({ action: "ping", stream: true });
      if (camLiveDesired) {
        sendCmd({ action: "cam_ping", cam_stream: true });
      }
    }
  }, 10000);

  const onVisibility = () => {
    if (document.visibilityState === "visible") {
      sendCmd({ action: "ping", stream: true });
      if (camLiveDesired) {
        sendCmd({ action: "cam_ping", cam_stream: true });
      }
    } else {
      sendCmd({ action: "stop", stream: false });
      if (camLiveDesired) {
        sendCmd({ action: "cam_stop", cam_stream: false });
      }
    }
  };
  document.addEventListener("visibilitychange", onVisibility);

  return {
    syncHistory: () => sendCmd({ action: "sync_history" }),
    snapPhoto: () => sendCmd({ action: "snap" }),
    setCamLive: (enabled) => {
      camLiveDesired = Boolean(enabled);
      if (camLiveDesired) {
        if (document.visibilityState === "visible") {
          sendCmd({ action: "cam_ping", cam_stream: true });
        }
      } else {
        sendCmd({ action: "cam_stop", cam_stream: false });
      }
    },
    disconnect: () => {
      clearInterval(leaseTimer);
      document.removeEventListener("visibilitychange", onVisibility);
      sendCmd({ action: "stop", stream: false });
      if (camLiveDesired) {
        sendCmd({ action: "cam_stop", cam_stream: false });
      }
      client.end(true);
    }
  };
}

export function formatAge(ms) {
  if (!ms) return "—";
  const sec = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (sec < 60) return `${sec}s ago`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ${sec % 60}s ago`;
  return `${Math.floor(min / 60)}h ${min % 60}m ago`;
}

export function resolvePushBaseUrl(cfg) {
  const raw = (cfg?.functionUrl || "").trim();
  if (!raw) return "";
  try {
    const u = new URL(raw);
    const cleanedPath = u.pathname.replace(/\/(rows|telemetry|ingest)\/?$/i, "").replace(/\/+$/, "");
    return `${u.origin}${cleanedPath}`;
  } catch {
    return "";
  }
}

function urlBase64ToUint8Array(base64String) {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; i++) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

function keysEqual(a, b) {
  if (!a || !b || a.byteLength !== b.byteLength) return false;
  const va = new Uint8Array(a);
  const vb = new Uint8Array(b);
  for (let i = 0; i < va.length; i++) {
    if (va[i] !== vb[i]) return false;
  }
  return true;
}

export async function subscribeWebPush(cfg, { forceResubscribe = false } = {}) {
  if (
    typeof window === "undefined" ||
    !("serviceWorker" in navigator) ||
    !("PushManager" in window)
  ) {
    return { supported: false, ok: false, reason: "PushManager unsupported" };
  }
  const base = resolvePushBaseUrl(cfg);
  if (!base) {
    return { supported: true, ok: false, reason: "no_backend_url" };
  }

  try {
    const keyRes = await fetch(`${base}/push/vapid-public-key`, { cache: "no-store" });
    const keyData = await keyRes.json().catch(() => ({}));
    if (!keyRes.ok || !keyData.publicKey) {
      return {
        supported: true,
        ok: false,
        reason: keyData.error || `HTTP ${keyRes.status}`
      };
    }

    const appServerKey = urlBase64ToUint8Array(keyData.publicKey);
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (sub && (forceResubscribe || !keysEqual(sub.options?.applicationServerKey, appServerKey.buffer))) {
      await sub.unsubscribe().catch(() => {});
      sub = null;
    }
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: appServerKey
      });
    }

    const deviceId = (cfg.mqttDeviceId || cfg.deviceId || "radar_1").trim();
    const saveRes = await fetch(`${base}/push/subscribe`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ device_id: deviceId, subscription: sub.toJSON() })
    });
    const saveData = await saveRes.json().catch(() => ({}));
    if (!saveRes.ok) {
      return {
        supported: true,
        ok: false,
        reason: saveData.error || `HTTP ${saveRes.status}`
      };
    }
    return { supported: true, ok: true };
  } catch (err) {
    return { supported: true, ok: false, reason: err?.message || "Push subscribe failed" };
  }
}

export async function unsubscribeWebPush(cfg) {
  if (typeof window === "undefined" || !("serviceWorker" in navigator)) return;
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = await reg?.pushManager?.getSubscription();
    if (!sub) return;
    const base = resolvePushBaseUrl(cfg);
    if (base) {
      await fetch(`${base}/push/unsubscribe`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ endpoint: sub.endpoint })
      }).catch(() => {});
    }
    await sub.unsubscribe();
  } catch {
    // Ignore cleanup failures
  }
}

export async function sendPresenceNotification(title, body) {
  if (typeof window === "undefined" || !("Notification" in window)) {
    return false;
  }
  if (Notification.permission !== "granted") {
    return false;
  }
  const options = {
    body,
    icon: "./icon-192.png",
    badge: "./icon-192.png",
    tag: "monitorx-presence",
    renotify: true,
    data: { url: "./?tab=photos" }
  };
  try {
    if ("serviceWorker" in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg?.showNotification) {
        await reg.showNotification(title, options);
        return true;
      }
    }
    const notif = new Notification(title, options);
    notif.onclick = () => {
      window.focus();
      window.dispatchEvent(new CustomEvent("monitorx:open-tab", { detail: "photos" }));
      notif.close();
    };
    return true;
  } catch {
    return false;
  }
}

export function playSonarPing(audioCtxRef) {
  try {
    audioCtxRef.current =
      audioCtxRef.current || new (window.AudioContext || window.webkitAudioContext)();
    const ctx = audioCtxRef.current;
    if (ctx.state === "suspended") ctx.resume();

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(1180, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(680, ctx.currentTime + 0.18);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.24);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.25);
  } catch {
    // Ignore Web Audio autoplay restrictions until user interacts
  }
}

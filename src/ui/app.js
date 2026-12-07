const DEFAULTS = {
  mode: "function",
  functionUrl: "https://monitorx.sgp.appwrite.run/rows",
  readSecret: "",
  appwriteEndpoint: "https://sgp.cloud.appwrite.io/v1",
  projectId: "6b14ff3e0017609d4a02",
  databaseId: "6b1501790037f8095c02",
  tableId: "6b1501dd001a9ac98983",
  deviceId: "",
  pollMs: 2000,
  staleSec: 20
};

const STORAGE_KEY = "monitorx_radar_cfg_v1";

const state = {
  cfg: loadConfig(),
  maxRangeMm: 6000,
  demoMode: false,
  soundEnabled: false,
  rows: [],
  activeTargets: [],
  trailPoints: [],
  servoAngle: 90,
  lastRowTimeMs: null,
  lastError: "",
  sweepDeg: -60,
  sweepDir: 1,
  wasDetected: false,
  pollTimer: null,
  deferredPrompt: null,
  audioCtx: null
};

const el = {
  canvas: document.getElementById("radarCanvas"),
  connPill: document.getElementById("connPill"),
  presencePill: document.getElementById("presencePill"),
  scopeMeta: document.getElementById("scopeMeta"),
  overlayMsg: document.getElementById("radarOverlayMsg"),
  lastSeenText: document.getElementById("lastSeenText"),
  statPresence: document.getElementById("statPresence"),
  statDistance: document.getElementById("statDistance"),
  statX: document.getElementById("statX"),
  statY: document.getElementById("statY"),
  statSpeed: document.getElementById("statSpeed"),
  statServo: document.getElementById("statServo"),
  statDevice: document.getElementById("statDevice"),
  statRssi: document.getElementById("statRssi"),
  eventList: document.getElementById("eventList"),
  demoBtn: document.getElementById("demoBtn"),
  soundBtn: document.getElementById("soundBtn"),
  installBtn: document.getElementById("installBtn"),
  settingsBtn: document.getElementById("settingsBtn"),
  refreshBtn: document.getElementById("refreshBtn"),
  settingsModal: document.getElementById("settingsModal"),
  settingsForm: document.getElementById("settingsForm"),
  closeSettingsBtn: document.getElementById("closeSettingsBtn"),
  resetSettingsBtn: document.getElementById("resetSettingsBtn"),
  cfgMode: document.getElementById("cfgMode"),
  functionFields: document.getElementById("functionFields"),
  appwriteFields: document.getElementById("appwriteFields"),
  cfgFunctionUrl: document.getElementById("cfgFunctionUrl"),
  cfgReadSecret: document.getElementById("cfgReadSecret"),
  cfgAppwriteEndpoint: document.getElementById("cfgAppwriteEndpoint"),
  cfgProjectId: document.getElementById("cfgProjectId"),
  cfgDatabaseId: document.getElementById("cfgDatabaseId"),
  cfgTableId: document.getElementById("cfgTableId"),
  cfgDeviceId: document.getElementById("cfgDeviceId"),
  cfgPollMs: document.getElementById("cfgPollMs"),
  cfgStaleSec: document.getElementById("cfgStaleSec")
};

function loadConfig() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? { ...DEFAULTS, ...JSON.parse(raw) } : { ...DEFAULTS };
  } catch {
    return { ...DEFAULTS };
  }
}

function saveConfig(cfg) {
  state.cfg = cfg;
  localStorage.setItem(STORAGE_KEY, JSON.stringify(cfg));
}

function playSonarPing() {
  if (!state.soundEnabled) return;
  try {
    state.audioCtx = state.audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const ctx = state.audioCtx;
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

function parseFrames(rawFrames) {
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

function extractTargetFromRow(row) {
  const frames = parseFrames(row.frames);
  const lastValidFrame = [...frames].reverse().find((f) => f && f.v !== false && (f.x !== undefined || f.y !== undefined));

  const hasCoords = row.x_mm !== null && row.x_mm !== undefined && row.y_mm !== null && row.y_mm !== undefined;
  const x = hasCoords ? Number(row.x_mm) : (lastValidFrame ? Number(lastValidFrame.x ?? 0) : null);
  const y = hasCoords ? Number(row.y_mm) : (lastValidFrame ? Number(lastValidFrame.y ?? 0) : null);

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

  const distMm = row.distance_mm !== null && row.distance_mm !== undefined
    ? Number(row.distance_mm)
    : (x !== null && y !== null ? Math.hypot(x, y) : (lastValidFrame?.d ?? 0));

  return {
    id: row.$id || row.id || "",
    createdAt: row.$createdAt || row.recorded_at || new Date().toISOString(),
    deviceId: row.device_id || "radar_1",
    valid,
    x: x ?? 0,
    y: y ?? 0,
    speed: row.speed_cms !== null && row.speed_cms !== undefined ? Number(row.speed_cms) : (lastValidFrame?.s ?? 0),
    distanceMm: distMm,
    servoAngle: row.servo_angle !== null && row.servo_angle !== undefined ? Number(row.servo_angle) : (lastValidFrame?.a ?? 90),
    targetCount: row.target_count !== null && row.target_count !== undefined ? Number(row.target_count) : (valid ? 1 : 0),
    rssi: row.wifi_rssi !== null && row.wifi_rssi !== undefined ? Number(row.wifi_rssi) : null,
    frames
  };
}

function buildTrailFromRows(rows) {
  const points = [];
  for (const row of rows.slice(0, 6)) {
    const frames = parseFrames(row.frames);
    if (frames.length) {
      for (const f of frames) {
        if (f && f.v !== false && typeof f.x === "number" && typeof f.y === "number" && f.y > 0) {
          points.push({ x: f.x, y: f.y });
        }
      }
    } else {
      const target = extractTargetFromRow(row);
      if (target.valid && target.y > 0) {
        points.push({ x: target.x, y: target.y });
      }
    }
  }
  return points.slice(-40);
}

async function fetchLiveRows() {
  if (state.demoMode) {
    renderDemoTick();
    return;
  }

  const cfg = state.cfg;
  try {
    let url;
    const headers = {};

    if (cfg.mode === "appwrite") {
      const base = cfg.appwriteEndpoint.replace(/\/+$/, "");
      const params = new URLSearchParams();
      params.append("queries[]", JSON.stringify({ method: "orderDesc", attribute: "$createdAt" }));
      params.append("queries[]", JSON.stringify({ method: "limit", values: [20] }));
      if (cfg.deviceId.trim()) {
        params.append("queries[]", JSON.stringify({ method: "equal", attribute: "device_id", values: [cfg.deviceId.trim()] }));
      }
      url = `${base}/tablesdb/${cfg.databaseId}/tables/${cfg.tableId}/rows?${params.toString()}`;
      headers["X-Appwrite-Project"] = cfg.projectId;
    } else {
      const parsed = new URL(cfg.functionUrl);
      parsed.searchParams.set("limit", "20");
      if (cfg.deviceId.trim()) {
        parsed.searchParams.set("device_id", cfg.deviceId.trim());
      }
      url = parsed.toString();
      if (cfg.readSecret.trim()) {
        headers["x-read-secret"] = cfg.readSecret.trim();
      }
    }

    const res = await fetch(url, { headers, cache: "no-store" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || data.message || `HTTP ${res.status}`);
    }

    state.lastError = "";
    state.rows = Array.isArray(data.rows) ? data.rows : [];
    applyRows(state.rows);
  } catch (err) {
    state.lastError = err.message || "Failed to reach database";
    updateUI();
  }
}

function applyRows(rows) {
  if (!rows.length) {
    state.activeTargets = [];
    state.trailPoints = [];
    state.lastRowTimeMs = null;
    updateUI();
    return;
  }

  const latest = extractTargetFromRow(rows[0]);
  const createdMs = Date.parse(latest.createdAt);
  state.lastRowTimeMs = Number.isNaN(createdMs) ? Date.now() : createdMs;
  state.servoAngle = latest.servoAngle;
  state.trailPoints = buildTrailFromRows(rows);

  const isFresh = (Date.now() - state.lastRowTimeMs) <= state.cfg.staleSec * 1000;
  if (latest.valid) {
    state.activeTargets = [{ ...latest, fresh: isFresh }];
    if (isFresh && !state.wasDetected) {
      playSonarPing();
    }
    state.wasDetected = isFresh;
  } else {
    state.activeTargets = [];
    state.wasDetected = false;
  }

  updateUI();
}

function renderDemoTick() {
  const t = Date.now() / 1000;
  const x = Math.round(Math.sin(t * 0.7) * 1650);
  const y = Math.round(2300 + Math.cos(t * 0.45) * 1100);
  const dist = Math.hypot(x, y);
  const angle = Math.round(180 - ((x + 3000) / 6000) * 180);

  const demoFrames = [];
  for (let i = 10; i >= 0; i--) {
    const dt = t - i * 0.25;
    demoFrames.push({
      t: Math.round(dt * 1000),
      v: true,
      x: Math.round(Math.sin(dt * 0.7) * 1650),
      y: Math.round(2300 + Math.cos(dt * 0.45) * 1100),
      s: Math.round(Math.cos(dt * 0.7) * 65),
      a: angle
    });
  }

  const row = {
    $id: "demo-live",
    $createdAt: new Date().toISOString(),
    device_id: "radar_demo",
    target_valid: true,
    target_count: 1,
    x_mm: x,
    y_mm: y,
    speed_cms: demoFrames[demoFrames.length - 1].s,
    distance_mm: dist,
    servo_angle: angle,
    wifi_rssi: -49,
    frames: JSON.stringify(demoFrames)
  };

  state.lastError = "";
  state.rows = [row, ...state.rows].slice(0, 12);
  applyRows(state.rows);
}

function formatAge(ms) {
  if (!ms) return "—";
  const sec = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (sec < 60) return `${sec}s ago`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ${sec % 60}s ago`;
  return `${Math.floor(min / 60)}h ${min % 60}m ago`;
}

function updateUI() {
  const latest = state.rows.length ? extractTargetFromRow(state.rows[0]) : null;
  const ageSec = state.lastRowTimeMs ? (Date.now() - state.lastRowTimeMs) / 1000 : Infinity;
  const isFresh = ageSec <= state.cfg.staleSec;

  if (state.demoMode) {
    el.connPill.textContent = "DEMO MODE";
    el.connPill.className = "pill pill-demo";
  } else if (state.lastError) {
    el.connPill.textContent = "ERROR";
    el.connPill.className = "pill pill-error";
  } else if (!latest) {
    el.connPill.textContent = "NO DATA";
    el.connPill.className = "pill pill-muted";
  } else if (isFresh) {
    el.connPill.textContent = "LIVE";
    el.connPill.className = "pill pill-live";
  } else {
    el.connPill.textContent = "STALE";
    el.connPill.className = "pill pill-stale";
  }

  if (state.lastError) {
    el.overlayMsg.textContent = `Connection issue: ${state.lastError}`;
    el.overlayMsg.classList.remove("hidden");
  } else {
    el.overlayMsg.classList.add("hidden");
  }

  const target = state.activeTargets[0];
  if (target && isFresh) {
    el.presencePill.textContent = `PERSON DETECTED (${target.targetCount || 1})`;
    el.presencePill.className = "pill pill-detected";
    el.statPresence.textContent = "Detected";
  } else if (target) {
    el.presencePill.textContent = "LAST SEEN (STALE)";
    el.presencePill.className = "pill pill-stale";
    el.statPresence.textContent = "Last seen";
  } else {
    el.presencePill.textContent = "CLEAR";
    el.presencePill.className = "pill pill-clear";
    el.statPresence.textContent = latest ? "Clear" : "—";
  }

  el.lastSeenText.textContent = state.lastRowTimeMs ? `Updated ${formatAge(state.lastRowTimeMs)}` : "No rows yet";
  el.scopeMeta.textContent = `${(state.maxRangeMm / 1000).toFixed(1)} m range · ±60° FOV`;

  if (latest) {
    el.statDistance.textContent = latest.valid ? `${(latest.distanceMm / 1000).toFixed(2)} m` : "—";
    el.statX.textContent = latest.valid ? `${latest.x} mm` : "—";
    el.statY.textContent = latest.valid ? `${latest.y} mm` : "—";
    el.statSpeed.textContent = latest.valid ? `${latest.speed} cm/s` : "—";
    el.statServo.textContent = `${latest.servoAngle}°`;
    el.statDevice.textContent = latest.deviceId;
    el.statRssi.textContent = latest.rssi !== null ? `${latest.rssi} dBm` : "—";
  } else {
    el.statDistance.textContent = "—";
    el.statX.textContent = "—";
    el.statY.textContent = "—";
    el.statSpeed.textContent = "—";
    el.statServo.textContent = "—";
    el.statDevice.textContent = "—";
    el.statRssi.textContent = "—";
  }

  renderEventList();
}

function renderEventList() {
  if (!state.rows.length) {
    el.eventList.innerHTML = `<li class="event-empty">No telemetry rows loaded yet.</li>`;
    return;
  }

  el.eventList.innerHTML = state.rows.slice(0, 12).map((row) => {
    const t = extractTargetFromRow(row);
    const ts = new Date(t.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
    const badge = t.valid
      ? `Person · ${(t.distanceMm / 1000).toFixed(2)}m (X:${t.x}, Y:${t.y})`
      : "No target in range";
    return `
      <li class="event-item ${t.valid ? "detected" : ""}">
        <div class="event-main">
          <span class="event-coords">${badge}</span>
          <span class="event-sub">${t.deviceId} · Servo ${t.servoAngle}°${t.frames.length ? ` · ${t.frames.length} frames` : ""}</span>
        </div>
        <span class="event-time">${ts}</span>
      </li>
    `;
  }).join("");
}

function resizeCanvas() {
  const rect = el.canvas.parentElement.getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  el.canvas.width = Math.max(300, Math.floor(rect.width * dpr));
  el.canvas.height = Math.max(240, Math.floor(rect.height * dpr));
}

function radarToCanvas(xMm, yMm, originX, originY, radius) {
  const scale = radius / state.maxRangeMm;
  return {
    px: originX + xMm * scale,
    py: originY - yMm * scale
  };
}

function drawRadarFrame(nowMs) {
  const ctx = el.canvas.getContext("2d");
  const w = el.canvas.width;
  const h = el.canvas.height;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);

  ctx.clearRect(0, 0, w, h);

  const originX = w / 2;
  const originY = h - 26 * dpr;
  const radius = Math.min(w * 0.45, h - 46 * dpr);

  // Sector clip (-60 deg to +60 deg around straight-up -90 deg)
  const startAngle = -Math.PI / 2 - Math.PI / 3;
  const endAngle = -Math.PI / 2 + Math.PI / 3;

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(originX, originY);
  ctx.arc(originX, originY, radius, startAngle, endAngle);
  ctx.closePath();
  ctx.fillStyle = "rgba(12, 42, 34, 0.42)";
  ctx.fill();
  ctx.clip();

  // Animated sweeping beam inside ±60° sector
  state.sweepDeg += state.sweepDir * 0.9;
  if (state.sweepDeg >= 60) {
    state.sweepDeg = 60;
    state.sweepDir = -1;
  } else if (state.sweepDeg <= -60) {
    state.sweepDeg = -60;
    state.sweepDir = 1;
  }

  const beamRad = -Math.PI / 2 + (state.sweepDeg * Math.PI) / 180;
  const trailSpan = state.sweepDir * -0.26;
  const grad = ctx.createRadialGradient(originX, originY, 0, originX, originY, radius);
  grad.addColorStop(0, "rgba(24, 224, 141, 0.25)");
  grad.addColorStop(1, "rgba(24, 224, 141, 0.04)");

  ctx.beginPath();
  ctx.moveTo(originX, originY);
  ctx.arc(originX, originY, radius, Math.min(beamRad, beamRad + trailSpan), Math.max(beamRad, beamRad + trailSpan));
  ctx.closePath();
  ctx.fillStyle = grad;
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(originX, originY);
  ctx.lineTo(originX + Math.cos(beamRad) * radius, originY + Math.sin(beamRad) * radius);
  ctx.strokeStyle = "rgba(105, 255, 190, 0.55)";
  ctx.lineWidth = 2 * dpr;
  ctx.stroke();

  // Servo aim indicator (servo 180=left, 90=up, 0=right -> offset = 90 - servoAngle)
  const servoOffsetDeg = Math.max(-60, Math.min(60, 90 - state.servoAngle));
  const servoRad = -Math.PI / 2 + (servoOffsetDeg * Math.PI) / 180;
  ctx.beginPath();
  ctx.moveTo(originX, originY);
  ctx.arc(originX, originY, radius * 0.94, servoRad - 0.06, servoRad + 0.06);
  ctx.closePath();
  ctx.fillStyle = "rgba(56, 189, 248, 0.16)";
  ctx.fill();

  ctx.beginPath();
  ctx.setLineDash([5 * dpr, 5 * dpr]);
  ctx.moveTo(originX, originY);
  ctx.lineTo(originX + Math.cos(servoRad) * radius, originY + Math.sin(servoRad) * radius);
  ctx.strokeStyle = "rgba(56, 189, 248, 0.7)";
  ctx.lineWidth = 1.5 * dpr;
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.restore();

  // Range rings & angular spokes
  const ringCount = state.maxRangeMm / 1000;
  ctx.font = `${11 * dpr}px ui-monospace, SFMono-Regular, monospace`;
  ctx.fillStyle = "rgba(126, 163, 152, 0.85)";
  ctx.textAlign = "left";

  for (let m = 1; m <= ringCount; m++) {
    const r = (m / ringCount) * radius;
    ctx.beginPath();
    ctx.arc(originX, originY, r, startAngle, endAngle);
    ctx.strokeStyle = m === ringCount ? "rgba(24, 224, 141, 0.4)" : "rgba(24, 224, 141, 0.18)";
    ctx.lineWidth = 1 * dpr;
    ctx.stroke();

    const lx = originX + Math.cos(endAngle) * r + 4 * dpr;
    const ly = originY + Math.sin(endAngle) * r + 4 * dpr;
    ctx.fillText(`${m}m`, lx, ly);
  }

  for (const deg of [-60, -30, 0, 30, 60]) {
    const a = -Math.PI / 2 + (deg * Math.PI) / 180;
    ctx.beginPath();
    ctx.moveTo(originX, originY);
    ctx.lineTo(originX + Math.cos(a) * radius, originY + Math.sin(a) * radius);
    ctx.strokeStyle = deg === 0 ? "rgba(24, 224, 141, 0.25)" : "rgba(24, 224, 141, 0.14)";
    ctx.lineWidth = 1 * dpr;
    ctx.stroke();
  }

  // Motion trail from batched frames
  const trailLen = state.trailPoints.length;
  for (let i = 0; i < trailLen; i++) {
    const pt = state.trailPoints[i];
    const { px, py } = radarToCanvas(pt.x, pt.y, originX, originY, radius);
    const alpha = 0.12 + (i / Math.max(1, trailLen)) * 0.45;
    ctx.beginPath();
    ctx.arc(px, py, 3.2 * dpr, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(24, 224, 141, ${alpha.toFixed(2)})`;
    ctx.fill();
  }

  // Active person blips
  const pulse = (nowMs % 1600) / 1600;
  for (const target of state.activeTargets) {
    const { px, py } = radarToCanvas(target.x, target.y, originX, originY, radius);
    const activeColor = target.fresh ? "24, 224, 141" : "245, 158, 11";

    // Expanding sonar ring
    ctx.beginPath();
    ctx.arc(px, py, (8 + pulse * 26) * dpr, 0, Math.PI * 2);
    ctx.strokeStyle = `rgba(${activeColor}, ${((1 - pulse) * 0.75).toFixed(2)})`;
    ctx.lineWidth = 2 * dpr;
    ctx.stroke();

    // Glow halo
    const halo = ctx.createRadialGradient(px, py, 0, px, py, 18 * dpr);
    halo.addColorStop(0, `rgba(${activeColor}, 0.9)`);
    halo.addColorStop(1, `rgba(${activeColor}, 0)`);
    ctx.beginPath();
    ctx.arc(px, py, 18 * dpr, 0, Math.PI * 2);
    ctx.fillStyle = halo;
    ctx.fill();

    // Core blip dot
    ctx.beginPath();
    ctx.arc(px, py, 5.5 * dpr, 0, Math.PI * 2);
    ctx.fillStyle = target.fresh ? "#b8ffe0" : "#fde68a";
    ctx.fill();

    // Label next to blip
    const label = `${(target.distanceMm / 1000).toFixed(2)}m (${target.x}, ${target.y})`;
    ctx.font = `bold ${11 * dpr}px ui-monospace, SFMono-Regular, monospace`;
    ctx.fillStyle = target.fresh ? "#c7ffe8" : "#fde68a";
    ctx.fillText(label, px + 10 * dpr, py - 8 * dpr);
  }

  // Radar sensor origin dot
  ctx.beginPath();
  ctx.arc(originX, originY, 5 * dpr, 0, Math.PI * 2);
  ctx.fillStyle = "#18e08d";
  ctx.fill();

  requestAnimationFrame(drawRadarFrame);
}

function startPolling() {
  if (state.pollTimer) clearInterval(state.pollTimer);
  fetchLiveRows();
  state.pollTimer = setInterval(fetchLiveRows, state.demoMode ? 300 : state.cfg.pollMs);
}

function syncSettingsForm() {
  const c = state.cfg;
  el.cfgMode.value = c.mode;
  el.cfgFunctionUrl.value = c.functionUrl;
  el.cfgReadSecret.value = c.readSecret;
  el.cfgAppwriteEndpoint.value = c.appwriteEndpoint;
  el.cfgProjectId.value = c.projectId;
  el.cfgDatabaseId.value = c.databaseId;
  el.cfgTableId.value = c.tableId;
  el.cfgDeviceId.value = c.deviceId;
  el.cfgPollMs.value = String(c.pollMs);
  el.cfgStaleSec.value = String(c.staleSec);

  const isAppwrite = c.mode === "appwrite";
  el.functionFields.classList.toggle("hidden", isAppwrite);
  el.appwriteFields.classList.toggle("hidden", !isAppwrite);
}

function wireEvents() {
  window.addEventListener("resize", resizeCanvas);

  document.querySelectorAll(".range-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".range-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      state.maxRangeMm = Number(btn.dataset.range);
      updateUI();
    });
  });

  el.demoBtn.addEventListener("click", () => {
    state.demoMode = !state.demoMode;
    el.demoBtn.classList.toggle("active", state.demoMode);
    if (!state.demoMode) {
      state.rows = [];
    }
    startPolling();
  });

  el.soundBtn.addEventListener("click", () => {
    state.soundEnabled = !state.soundEnabled;
    el.soundBtn.textContent = state.soundEnabled ? "Sound: On" : "Sound: Off";
    el.soundBtn.classList.toggle("active", state.soundEnabled);
    if (state.soundEnabled) playSonarPing();
  });

  el.refreshBtn.addEventListener("click", fetchLiveRows);

  el.settingsBtn.addEventListener("click", () => {
    syncSettingsForm();
    el.settingsModal.showModal();
  });

  el.closeSettingsBtn.addEventListener("click", () => el.settingsModal.close());

  el.cfgMode.addEventListener("change", () => {
    const isAppwrite = el.cfgMode.value === "appwrite";
    el.functionFields.classList.toggle("hidden", isAppwrite);
    el.appwriteFields.classList.toggle("hidden", !isAppwrite);
  });

  el.resetSettingsBtn.addEventListener("click", () => {
    saveConfig({ ...DEFAULTS });
    syncSettingsForm();
  });

  el.settingsForm.addEventListener("submit", (e) => {
    e.preventDefault();
    saveConfig({
      mode: el.cfgMode.value,
      functionUrl: el.cfgFunctionUrl.value.trim() || DEFAULTS.functionUrl,
      readSecret: el.cfgReadSecret.value.trim(),
      appwriteEndpoint: el.cfgAppwriteEndpoint.value.trim() || DEFAULTS.appwriteEndpoint,
      projectId: el.cfgProjectId.value.trim() || DEFAULTS.projectId,
      databaseId: el.cfgDatabaseId.value.trim() || DEFAULTS.databaseId,
      tableId: el.cfgTableId.value.trim() || DEFAULTS.tableId,
      deviceId: el.cfgDeviceId.value.trim(),
      pollMs: Number(el.cfgPollMs.value) || 2000,
      staleSec: Number(el.cfgStaleSec.value) || 20
    });
    el.settingsModal.close();
    startPolling();
  });

  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    state.deferredPrompt = event;
    el.installBtn.classList.remove("hidden");
  });

  el.installBtn.addEventListener("click", async () => {
    if (!state.deferredPrompt) return;
    state.deferredPrompt.prompt();
    await state.deferredPrompt.userChoice;
    state.deferredPrompt = null;
    el.installBtn.classList.add("hidden");
  });
}

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  });
}

resizeCanvas();
wireEvents();
startPolling();
requestAnimationFrame(drawRadarFrame);

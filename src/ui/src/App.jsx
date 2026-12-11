import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import RadarCanvas from "./components/RadarCanvas";
import SettingsModal from "./components/SettingsModal";
import {
  buildTrailFromRows,
  clearConfig,
  connectHiveMqStream,
  extractTargetFromRow,
  extractTargetsFromRow,
  fetchRadarRows,
  formatAge,
  generateDemoRow,
  loadConfig,
  playSonarPing,
  saveConfig,
  sendPresenceNotification,
  subscribeAppwriteRealtime,
  subscribeWebPush,
  unsubscribeWebPush
} from "./utils/radarData";

const ALERTS_STORAGE_KEY = "monitorx_alerts_enabled";

export default function App({ needRefresh, onUpdateSW }) {
  const [config, setConfig] = useState(loadConfig);
  const [maxRangeMm, setMaxRangeMm] = useState(6000);
  const [demoMode, setDemoMode] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(false);
  const [alertsEnabled, setAlertsEnabled] = useState(() => {
    try {
      return localStorage.getItem(ALERTS_STORAGE_KEY) === "1";
    } catch {
      return false;
    }
  });
  const [alertBanner, setAlertBanner] = useState(null);
  const [rows, setRows] = useState([]);
  const [lastError, setLastError] = useState("");
  const [streamReady, setStreamReady] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [deferredPrompt, setDeferredPrompt] = useState(null);
  const [, setTick] = useState(0);

  const audioCtxRef = useRef(null);
  const wasDetectedRef = useRef(false);
  const prevCountRef = useRef(0);
  const prevMqttCountRef = useRef(0);
  const lastNotifyAtRef = useRef(0);
  const soundEnabledRef = useRef(soundEnabled);
  const alertsEnabledRef = useRef(alertsEnabled);
  const mqttCtrlRef = useRef(null);

  soundEnabledRef.current = soundEnabled;
  alertsEnabledRef.current = alertsEnabled;

  const refreshLive = useCallback(async () => {
    if (demoMode) {
      setLastError("");
      setRows((prev) => [generateDemoRow(), ...prev].slice(0, 12));
      return;
    }
    if (config.mode === "mqtt") {
      mqttCtrlRef.current?.syncHistory();
      return;
    }
    try {
      const nextRows = await fetchRadarRows(config);
      setLastError("");
      setRows(nextRows);
    } catch (err) {
      setLastError(err.message || "Failed to reach database");
    }
  }, [config, demoMode]);

  useEffect(() => {
    if (demoMode) {
      setStreamReady(false);
      refreshLive();
      const timer = setInterval(refreshLive, 300);
      return () => clearInterval(timer);
    }

    if (config.mode === "mqtt") {
      setLastError("");
      setStreamReady(false);
      const ctrl = connectHiveMqStream(config, {
        onStatus: (connected) => {
          setStreamReady(connected);
          if (connected) setLastError("");
        },
        onTelemetry: (row) => {
          setLastError("");
          setRows((prev) => [row, ...prev].slice(0, 40));
        },
        onHistory: (historyRows) => {
          if (historyRows.length) {
            setRows((prev) => {
              const seen = new Set(prev.map((r) => r.$id));
              const merged = [...prev, ...historyRows.filter((h) => !seen.has(h.$id))];
              return merged.slice(0, 60);
            });
          }
        },
        onEvent: (evt) => {
          if (evt?.event === "cleared") {
            prevMqttCountRef.current = 0;
            return;
          }
          if (evt?.event !== "entered" && evt?.event !== "count_changed") return;

          const count = Number(evt.target_count || 1);
          const isNewArrival = evt.event === "entered" || count > prevMqttCountRef.current;
          prevMqttCountRef.current = count;
          if (!isNewArrival) return;

          if (soundEnabledRef.current) {
            playSonarPing(audioCtxRef);
          }
          if (alertsEnabledRef.current) {
            const distM = ((Number(evt.distance_mm) || 0) / 1000).toFixed(2);
            const title =
              evt.event === "entered" && count > 1
                ? `${count} people in proximity`
                : "New person in proximity";
            const body =
              count > 1
                ? `${count} people in range · Closest at ${distM} m`
                : `${distM} m away · X: ${evt.x_mm ?? 0} mm, Y: ${evt.y_mm ?? 0} mm`;
            setAlertBanner({ title, body });
            sendPresenceNotification(title, body);
          }
        },
        onError: (err) => {
          setLastError(err?.message || "HiveMQ connection failed");
        }
      });
      mqttCtrlRef.current = ctrl;
      return () => {
        ctrl.disconnect();
        mqttCtrlRef.current = null;
        setStreamReady(false);
      };
    }

    refreshLive();

    if (config.mode === "appwrite") {
      let unsubscribe = () => {};
      let cancelled = false;

      subscribeAppwriteRealtime(
        config,
        (payload) => {
          if (cancelled) return;
          setLastError("");
          setStreamReady(true);
          setRows((prev) => {
            const id = payload.$id;
            const filtered = id ? prev.filter((r) => r.$id !== id) : prev;
            return [payload, ...filtered].slice(0, 20);
          });
        },
        (err) => {
          if (!cancelled) {
            setStreamReady(false);
            setLastError(err?.message || "Realtime connection failed");
          }
        }
      ).then((fn) => {
        if (cancelled) {
          fn();
        } else {
          unsubscribe = fn;
          setStreamReady(true);
        }
      });

      return () => {
        cancelled = true;
        setStreamReady(false);
        unsubscribe();
      };
    }

    setStreamReady(false);
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") {
        refreshLive();
      }
    }, config.pollMs);

    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        refreshLive();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [refreshLive, demoMode, config]);

  useEffect(() => {
    const ageTimer = setInterval(() => setTick((n) => n + 1), 1000);
    return () => clearInterval(ageTimer);
  }, []);

  useEffect(() => {
    const onPrompt = (event) => {
      event.preventDefault();
      setDeferredPrompt(event);
    };
    window.addEventListener("beforeinstallprompt", onPrompt);
    return () => window.removeEventListener("beforeinstallprompt", onPrompt);
  }, []);

  useEffect(() => {
    if (!alertBanner) return undefined;
    const t = setTimeout(() => setAlertBanner(null), 4500);
    return () => clearTimeout(t);
  }, [alertBanner]);

  useEffect(() => {
    if (
      alertsEnabled &&
      config.functionUrl?.trim() &&
      typeof window !== "undefined" &&
      "Notification" in window &&
      Notification.permission === "granted"
    ) {
      subscribeWebPush(config);
    }
  }, [alertsEnabled, config]);

  const latest = useMemo(() => (rows.length ? extractTargetFromRow(rows[0]) : null), [rows]);
  const lastRowTimeMs = useMemo(() => {
    if (!latest) return null;
    const ms = Date.parse(latest.createdAt);
    return Number.isNaN(ms) ? Date.now() : ms;
  }, [latest]);

  const isFresh = lastRowTimeMs ? (Date.now() - lastRowTimeMs) / 1000 <= config.staleSec : false;
  const activeTargets = useMemo(() => {
    if (!rows.length) return [];
    return extractTargetsFromRow(rows[0], isFresh);
  }, [rows, isFresh]);
  const trailPoints = useMemo(() => buildTrailFromRows(rows), [rows]);

  useEffect(() => {
    if (config.mode === "mqtt" && !demoMode) {
      return;
    }
    const detectedNow = Boolean(activeTargets.length && isFresh);
    const liveCount = detectedNow ? Math.max(activeTargets.length, latest?.targetCount || 0) : 0;
    const topRowId = rows[0]?.$id ? String(rows[0].$id) : "";
    const isLiveEvent = Boolean(topRowId) && !topRowId.startsWith("hist-");

    if (detectedNow && !wasDetectedRef.current && soundEnabled) {
      playSonarPing(audioCtxRef);
    }

    if (
      alertsEnabled &&
      isLiveEvent &&
      detectedNow &&
      (prevCountRef.current === 0 || liveCount > prevCountRef.current)
    ) {
      const nowMs = Date.now();
      if (nowMs - lastNotifyAtRef.current >= 8000) {
        lastNotifyAtRef.current = nowMs;
        const title =
          prevCountRef.current === 0 && liveCount > 1
            ? `${liveCount} people in proximity`
            : "New person in proximity";
        const distM = latest?.valid ? (latest.distanceMm / 1000).toFixed(2) : null;
        const body =
          liveCount > 1 && distM
            ? `${liveCount} people in range · Closest at ${distM} m`
            : latest?.valid
              ? `${distM} m away · X: ${latest.x} mm, Y: ${latest.y} mm`
              : `${latest?.deviceId || "Radar"} detected movement`;
        setAlertBanner({ title, body });
        sendPresenceNotification(title, body);
      }
    }

    wasDetectedRef.current = detectedNow;
    prevCountRef.current = liveCount;
  }, [activeTargets, isFresh, latest, rows, soundEnabled, alertsEnabled, config.mode, demoMode]);

  const handleToggleAlerts = async () => {
    if (alertsEnabled) {
      try {
        localStorage.setItem(ALERTS_STORAGE_KEY, "0");
      } catch {}
      setAlertsEnabled(false);
      setAlertBanner(null);
      await unsubscribeWebPush(config);
      return;
    }

    try {
      localStorage.setItem(ALERTS_STORAGE_KEY, "1");
    } catch {}
    setAlertsEnabled(true);

    if (typeof window === "undefined" || !("Notification" in window)) {
      setAlertBanner({
        title: "In-app alerts enabled",
        body: "On iPhone, Share -> Add to Home Screen for iOS Push Notifications."
      });
      return;
    }

    let perm = Notification.permission;
    if (perm === "default") {
      perm = await Notification.requestPermission();
    }
    if (perm === "granted") {
      const pushRes = await subscribeWebPush(config);
      if (pushRes.ok) {
        setAlertBanner({
          title: "Background Push Enabled",
          body: "Lock-screen alerts will fire even when this PWA is closed."
        });
      } else if (pushRes.reason === "no_backend_url") {
        setAlertBanner({
          title: "Open-app alerts enabled",
          body: "Add Push Backend URL in Settings > Advanced for closed-app alerts."
        });
      } else {
        setAlertBanner({
          title: "Open-app alerts enabled",
          body: `Background push note: ${pushRes.reason}`
        });
      }
      sendPresenceNotification("MonitorX Alerts Enabled", "Watching radar for new arrivals.");
    } else {
      setAlertBanner({
        title: "In-app alerts enabled",
        body: "OS notification permission is denied in browser settings."
      });
    }
  };

  const handleInstall = async () => {
    if (!deferredPrompt) return;
    deferredPrompt.prompt();
    await deferredPrompt.userChoice;
    setDeferredPrompt(null);
  };

  let connLabel = "NO DATA";
  let connClass = "pill pill-muted";
  if (demoMode) {
    connLabel = "DEMO MODE";
    connClass = "pill pill-demo";
  } else if (lastError) {
    connLabel = "ERROR";
    connClass = "pill pill-error";
  } else if (config.mode === "mqtt") {
    connLabel = streamReady ? (isFresh ? "MQTT LIVE" : "MQTT READY") : "MQTT CONNECTING";
    connClass = streamReady ? (isFresh ? "pill pill-live" : "pill pill-stale") : "pill pill-muted";
  } else if (config.mode === "appwrite" && streamReady) {
    connLabel = isFresh ? "REALTIME" : "REALTIME (IDLE)";
    connClass = isFresh ? "pill pill-live" : "pill pill-stale";
  } else if (latest) {
    connLabel = isFresh ? "LIVE" : "STALE";
    connClass = isFresh ? "pill pill-live" : "pill pill-stale";
  }

  let presenceLabel = "CLEAR";
  let presenceClass = "pill pill-clear";
  let presenceStat = latest ? "Clear" : "—";
  const detectedCount = Math.max(activeTargets.length, latest?.targetCount || 0);
  if (activeTargets.length && isFresh) {
    presenceLabel = `PERSON DETECTED (${detectedCount})`;
    presenceClass = "pill pill-detected";
    presenceStat = `${detectedCount} detected`;
  } else if (activeTargets.length) {
    presenceLabel = "LAST SEEN (STALE)";
    presenceClass = "pill pill-stale";
    presenceStat = "Last seen";
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <img src="./icon.svg" alt="" className="brand-icon" />
          <div>
            <h1>MonitorX Radar</h1>
            <p className="subtitle">HLK-LD2450 mmWave Presence &amp; Tracking</p>
          </div>
        </div>

        <div className="status-cluster">
          <span className={connClass}>{connLabel}</span>
          <span className={presenceClass}>{presenceLabel}</span>
        </div>

        <div className="actions">
          <button
            type="button"
            className={`btn btn-ghost ${demoMode ? "active" : ""}`}
            onClick={() => {
              setDemoMode((prev) => !prev);
              setRows([]);
            }}
          >
            Demo
          </button>
          <button
            type="button"
            className={`btn btn-ghost ${soundEnabled ? "active" : ""}`}
            onClick={() => {
              const next = !soundEnabled;
              setSoundEnabled(next);
              if (next) playSonarPing(audioCtxRef);
            }}
          >
            {soundEnabled ? "Sound: On" : "Sound: Off"}
          </button>
          <button
            type="button"
            className={`btn btn-ghost ${alertsEnabled ? "active" : ""}`}
            onClick={handleToggleAlerts}
          >
            {alertsEnabled ? "Alerts: On" : "Alerts: Off"}
          </button>
          {deferredPrompt && (
            <button type="button" className="btn btn-accent" onClick={handleInstall}>
              Install App
            </button>
          )}
          <button type="button" className="btn btn-ghost" onClick={() => setSettingsOpen(true)}>
            Settings
          </button>
        </div>
      </header>

      {needRefresh && (
        <div className="sw-banner">
          <span>A new version of MonitorX Radar is ready.</span>
          <button type="button" className="btn btn-sm btn-accent" onClick={onUpdateSW}>
            Reload &amp; Update
          </button>
        </div>
      )}

      {alertBanner && (
        <div className="sw-banner alert-toast" role="status">
          <div>
            <strong>{alertBanner.title}</strong>
            <div className="muted">{alertBanner.body}</div>
          </div>
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            onClick={() => setAlertBanner(null)}
          >
            Dismiss
          </button>
        </div>
      )}

      <main className="workspace">
        <section className="radar-panel card">
          <div className="panel-header">
            <div>
              <h2>Radar Scope</h2>
              <span className="muted">
                {(maxRangeMm / 1000).toFixed(1)} m range · ±60° FOV
              </span>
            </div>
            <div className="range-switch" role="group" aria-label="Radar Range">
              {[3000, 4000, 6000].map((r) => (
                <button
                  key={r}
                  type="button"
                  className={`range-btn ${maxRangeMm === r ? "active" : ""}`}
                  onClick={() => setMaxRangeMm(r)}
                >
                  {r / 1000}m
                </button>
              ))}
            </div>
          </div>

          <div className="radar-stage">
            <RadarCanvas
              activeTargets={activeTargets}
              trailPoints={trailPoints}
              maxRangeMm={maxRangeMm}
            />
            {lastError && (
              <div className="radar-overlay">
                <span>Connection issue: {lastError}</span>
                <button
                  type="button"
                  className="btn btn-sm btn-accent"
                  onClick={() => setSettingsOpen(true)}
                >
                  Settings
                </button>
              </div>
            )}
          </div>

          <div className="legend">
            <span>
              <i className="dot dot-active" /> Active person blip
            </span>
            <span>
              <i className="dot dot-trail" /> Recent path trail
            </span>
          </div>
        </section>

        <aside className="telemetry-col">
          <section className="card stats-card">
            <div className="panel-header">
              <h2>Live Telemetry</h2>
              <span className="muted">
                {lastRowTimeMs ? `Updated ${formatAge(lastRowTimeMs)}` : "No rows yet"}
              </span>
            </div>

            <div className="stats-grid">
              <div className="stat">
                <span className="stat-label">Presence</span>
                <strong className="stat-value">{presenceStat}</strong>
              </div>
              <div className="stat">
                <span className="stat-label">Distance</span>
                <strong className="stat-value">
                  {latest?.valid ? `${(latest.distanceMm / 1000).toFixed(2)} m` : "—"}
                </strong>
              </div>
              <div className="stat">
                <span className="stat-label">X Offset</span>
                <strong className="stat-value">{latest?.valid ? `${latest.x} mm` : "—"}</strong>
              </div>
              <div className="stat">
                <span className="stat-label">Y Forward</span>
                <strong className="stat-value">{latest?.valid ? `${latest.y} mm` : "—"}</strong>
              </div>
              <div className="stat">
                <span className="stat-label">Speed</span>
                <strong className="stat-value">
                  {latest?.valid ? `${latest.speed} cm/s` : "—"}
                </strong>
              </div>
              <div className="stat">
                <span className="stat-label">Device</span>
                <strong className="stat-value">{latest ? latest.deviceId : "—"}</strong>
              </div>
              <div className="stat">
                <span className="stat-label">Wi-Fi RSSI</span>
                <strong className="stat-value">
                  {latest && latest.rssi !== null ? `${latest.rssi} dBm` : "—"}
                </strong>
              </div>
            </div>
          </section>

          <section className="card log-card">
            <div className="panel-header">
              <h2>Recent Detections</h2>
              <button type="button" className="btn btn-sm btn-ghost" onClick={refreshLive}>
                {config.mode === "mqtt" ? "Sync 24h" : "Refresh"}
              </button>
            </div>
            <ul className="event-list">
              {!rows.length ? (
                <li className="event-empty">No telemetry rows loaded yet.</li>
              ) : (
                rows.slice(0, 15).map((row) => {
                  const t = extractTargetFromRow(row);
                  const ts = new Date(t.createdAt).toLocaleTimeString([], {
                    hour: "2-digit",
                    minute: "2-digit",
                    second: "2-digit"
                  });
                  return (
                    <li
                      key={t.id || t.createdAt}
                      className={`event-item ${t.valid ? "detected" : ""}`}
                    >
                      <div className="event-main">
                        <span className="event-coords">
                          {t.valid
                            ? `Person · ${(t.distanceMm / 1000).toFixed(2)}m (X:${t.x}, Y:${t.y})`
                            : "No target in range"}
                        </span>
                        <span className="event-sub">
                          {t.deviceId} · {t.targetCount} target{t.targetCount === 1 ? "" : "s"}
                          {t.frames.length ? ` · ${t.frames.length} frames` : ""}
                        </span>
                      </div>
                      <span className="event-time">{ts}</span>
                    </li>
                  );
                })
              )}
            </ul>
          </section>
        </aside>
      </main>

      <SettingsModal
        open={settingsOpen}
        config={config}
        onClose={() => setSettingsOpen(false)}
        onSave={(nextCfg) => {
          saveConfig(nextCfg);
          setConfig(nextCfg);
        }}
        onClear={() => {
          const nextCfg = clearConfig();
          setConfig(nextCfg);
          setRows([]);
          return nextCfg;
        }}
      />
    </div>
  );
}

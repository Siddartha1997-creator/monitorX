import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import RadarCanvas from "./components/RadarCanvas";
import SettingsModal from "./components/SettingsModal";
import {
  buildTrailFromRows,
  clearConfig,
  clearSavedPhotos,
  connectHiveMqStream,
  extractTargetFromRow,
  extractTargetsFromRow,
  fetchRadarRows,
  formatAge,
  generateDemoRow,
  loadConfig,
  loadSavedPhotos,
  playSonarPing,
  saveConfig,
  savePhotos,
  sendPresenceNotification,
  subscribeAppwriteRealtime,
  subscribeWebPush,
  unsubscribeWebPush
} from "./utils/radarData";

const ALERTS_STORAGE_KEY = "monitorx_alerts_enabled";

function readInitialTab() {
  try {
    const params = new URLSearchParams(window.location.search);
    return params.get("tab") === "photos" ? "photos" : "radar";
  } catch {
    return "radar";
  }
}

export default function App({ needRefresh, onUpdateSW }) {
  const [config, setConfig] = useState(loadConfig);
  const [activeTab, setActiveTab] = useState(readInitialTab);
  const [photos, setPhotos] = useState(loadSavedPhotos);
  const [selectedPhotoId, setSelectedPhotoId] = useState(null);
  const [unreadPhotos, setUnreadPhotos] = useState(0);
  const [liveFrame, setLiveFrame] = useState(null);
  const [liveFps, setLiveFps] = useState(0);
  const [livePaused, setLivePaused] = useState(false);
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
  const activeTabRef = useRef(activeTab);
  const liveFrameTimestampsRef = useRef([]);
  const mqttCtrlRef = useRef(null);

  soundEnabledRef.current = soundEnabled;
  alertsEnabledRef.current = alertsEnabled;
  activeTabRef.current = activeTab;

  const openPhotosTab = useCallback(() => {
    setActiveTab("photos");
    setUnreadPhotos(0);
  }, []);

  const openLiveTab = useCallback(() => {
    setLivePaused(false);
    setActiveTab("live");
  }, []);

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
        onPhoto: (photo) => {
          setPhotos((prev) => {
            if (prev.some((p) => p.id === photo.id)) {
              return prev;
            }
            const next = [photo, ...prev].slice(0, 8);
            savePhotos(next);
            if (activeTabRef.current !== "photos") {
              setUnreadPhotos((n) => n + 1);
            }
            return next;
          });
          setSelectedPhotoId(photo.id);
        },
        onLiveFrame: (frame) => {
          const nowMs = Date.now();
          const recent = liveFrameTimestampsRef.current.filter((t) => nowMs - t <= 2000);
          recent.push(nowMs);
          liveFrameTimestampsRef.current = recent;
          setLiveFps(recent.length > 1 ? Number((recent.length / 2).toFixed(1)) : 1);
          setLiveFrame(frame);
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
    if (demoMode || config.mode !== "mqtt" || !streamReady) {
      return undefined;
    }
    const enableLive = activeTab === "live" && !livePaused;
    mqttCtrlRef.current?.setCamLive?.(enableLive);
    if (!enableLive) {
      liveFrameTimestampsRef.current = [];
      setLiveFps(0);
    }
    return () => {
      if (enableLive) {
        mqttCtrlRef.current?.setCamLive?.(false);
      }
    };
  }, [activeTab, livePaused, demoMode, config.mode, streamReady]);

  useEffect(() => {
    const onWindowTab = (event) => {
      if (event?.detail === "photos") {
        openPhotosTab();
      }
    };
    const onSwMessage = (event) => {
      if (event?.data?.type === "OPEN_TAB" && event.data.tab === "photos") {
        openPhotosTab();
      }
    };
    window.addEventListener("monitorx:open-tab", onWindowTab);
    navigator.serviceWorker?.addEventListener("message", onSwMessage);
    return () => {
      window.removeEventListener("monitorx:open-tab", onWindowTab);
      navigator.serviceWorker?.removeEventListener("message", onSwMessage);
    };
  }, [openPhotosTab]);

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
      const pushRes = await subscribeWebPush(config, { forceResubscribe: true });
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
          <button
            type="button"
            className={`btn btn-ghost btn-live ${activeTab === "live" && !livePaused ? "active" : ""}`}
            onClick={() => {
              if (activeTab === "live") {
                setActiveTab("radar");
              } else {
                openLiveTab();
              }
            }}
          >
            {activeTab === "live" && !livePaused ? "Live: On" : "Live Cam"}
          </button>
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
          <div className="toast-actions">
            <button
              type="button"
              className="btn btn-sm btn-accent"
              onClick={() => {
                openPhotosTab();
                setAlertBanner(null);
              }}
            >
              View Photo
            </button>
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              onClick={() => setAlertBanner(null)}
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      <nav className="tab-bar" aria-label="Views">
        <button
          type="button"
          className={`tab-btn ${activeTab === "radar" ? "active" : ""}`}
          onClick={() => setActiveTab("radar")}
        >
          Radar Scope
        </button>
        <button
          type="button"
          className={`tab-btn ${activeTab === "photos" ? "active" : ""}`}
          onClick={openPhotosTab}
        >
          <span>Photos</span>
          {(unreadPhotos > 0 || photos.length > 0) && (
            <span className={`tab-badge ${unreadPhotos > 0 ? "unread" : ""}`}>
              {unreadPhotos > 0 ? `${unreadPhotos} new` : photos.length}
            </span>
          )}
        </button>
        <button
          type="button"
          className={`tab-btn ${activeTab === "live" ? "active" : ""}`}
          onClick={openLiveTab}
        >
          <span>Live</span>
          <span className={`tab-badge ${activeTab === "live" && !livePaused && liveFrame ? "unread" : ""}`}>
            {activeTab === "live"
              ? livePaused
                ? "PAUSED"
                : liveFrame
                  ? `${liveFps} fps`
                  : "ON"
              : "CAM"}
          </span>
        </button>
      </nav>

      {activeTab === "live" ? (
        <main className="photos-layout">
          <section className="card photo-viewer-card">
            <div className="panel-header">
              <div>
                <h2>Live Camera Stream</h2>
                <span className="muted">
                  On-demand ESP32-S3-CAM stream (stops automatically when you leave this tab)
                </span>
              </div>
              <div className="photo-actions">
                {config.mode === "mqtt" && !demoMode && (
                  <button
                    type="button"
                    className={`btn btn-sm ${livePaused ? "btn-accent" : "btn-ghost"}`}
                    disabled={!streamReady}
                    onClick={() => setLivePaused((prev) => !prev)}
                  >
                    {livePaused ? "Start Live" : "Stop Stream"}
                  </button>
                )}
                {liveFrame && (
                  <button
                    type="button"
                    className="btn btn-sm btn-accent"
                    onClick={() => {
                      const saved = { ...liveFrame, id: `live-save-${Date.now()}`, event: "manual" };
                      setPhotos((prev) => {
                        const next = [saved, ...prev].slice(0, 8);
                        savePhotos(next);
                        return next;
                      });
                      setSelectedPhotoId(saved.id);
                      openPhotosTab();
                    }}
                  >
                    Save to Photos
                  </button>
                )}
              </div>
            </div>

            {config.mode !== "mqtt" || demoMode ? (
              <div className="photo-empty">
                <p>Live camera requires HiveMQ On-Demand MQTT mode.</p>
                <span className="muted">
                  Switch out of Demo mode and select MQTT mode in Settings to stream.
                </span>
              </div>
            ) : livePaused ? (
              <div className="photo-empty">
                <p>Live stream paused.</p>
                <span className="muted">
                  Sent stop command to ESP32-S3-CAM (`monitorx/radar_1/cmd`). Tap Start Live to
                  resume on-demand streaming.
                </span>
              </div>
            ) : !liveFrame ? (
              <div className="photo-empty">
                <p>{streamReady ? "Starting camera stream..." : "Connecting to MQTT..."}</p>
                <span className="muted">
                  Sent wake-up lease to ESP32-S3-CAM (`monitorx/radar_1/cmd`). Streaming live on
                  demand only while this Live tab is visible.
                </span>
              </div>
            ) : (
              <div className="photo-viewer">
                <div className="photo-frame">
                  <img
                    src={liveFrame.dataUrl}
                    alt="Live ESP32-S3-CAM feed"
                    className="photo-img"
                  />
                </div>
                <div className="photo-meta">
                  <div>
                    <strong>
                      LIVE · {liveFrame.width}×{liveFrame.height} · ~{liveFps} FPS
                    </strong>
                    <div className="muted">
                      Updated {formatAge(Date.parse(liveFrame.createdAt))} · Auto-pauses off-tab
                    </div>
                  </div>
                </div>
              </div>
            )}
          </section>
        </main>
      ) : activeTab === "photos" ? (
        <main className="photos-layout">
          <section className="card photo-viewer-card">
            <div className="panel-header">
              <div>
                <h2>Proximity Snapshots</h2>
                <span className="muted">
                  Captured by ESP32-S3-CAM on new arrivals ({photos.length} saved)
                </span>
              </div>
              <div className="photo-actions">
                {config.mode === "mqtt" && (
                  <>
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      disabled={!streamReady}
                      onClick={openLiveTab}
                    >
                      Live Feed
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-accent"
                      disabled={!streamReady}
                      onClick={() => mqttCtrlRef.current?.snapPhoto?.()}
                    >
                      Snap Now
                    </button>
                  </>
                )}
                {photos.length > 0 && (
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    onClick={() => {
                      clearSavedPhotos();
                      setPhotos([]);
                      setSelectedPhotoId(null);
                      setUnreadPhotos(0);
                    }}
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>

            {(() => {
              const activePhoto =
                photos.find((p) => p.id === selectedPhotoId) || photos[0] || null;
              if (!activePhoto) {
                return (
                  <div className="photo-empty">
                    <p>No arrival photos received yet.</p>
                    <span className="muted">
                      When a new person enters proximity (or you tap Snap Now), the ESP32-S3-CAM
                      publishes the snapshot here automatically.
                    </span>
                  </div>
                );
              }
              const capturedTime = new Date(activePhoto.createdAt).toLocaleString();
              return (
                <div className="photo-viewer">
                  <div className="photo-frame">
                    <img
                      src={activePhoto.dataUrl}
                      alt={`Capture from ${activePhoto.deviceId}`}
                      className="photo-img"
                    />
                  </div>
                  <div className="photo-meta">
                    <div>
                      <strong>
                        {activePhoto.event === "manual"
                          ? "Manual snapshot"
                          : "New person in proximity"}
                      </strong>
                      <div className="muted">
                        {capturedTime} · {activePhoto.width}×{activePhoto.height}
                        {activePhoto.distanceMm > 0
                          ? ` · ${(activePhoto.distanceMm / 1000).toFixed(2)} m (X: ${activePhoto.xMm} mm, Y: ${activePhoto.yMm} mm)`
                          : ""}
                      </div>
                    </div>
                    <a
                      className="btn btn-sm btn-ghost"
                      href={activePhoto.dataUrl}
                      download={`monitorx-${activePhoto.id}.jpg`}
                    >
                      Save JPEG
                    </a>
                  </div>
                </div>
              );
            })()}
          </section>

          {photos.length > 1 && (
            <section className="card">
              <div className="panel-header">
                <h2>Recent Captures</h2>
                <span className="muted">Tap a photo to inspect</span>
              </div>
              <div className="photo-grid">
                {photos.map((photo) => {
                  const isSelected =
                    (selectedPhotoId ? photo.id === selectedPhotoId : photo.id === photos[0]?.id);
                  return (
                    <button
                      key={photo.id}
                      type="button"
                      className={`photo-thumb ${isSelected ? "active" : ""}`}
                      onClick={() => setSelectedPhotoId(photo.id)}
                    >
                      <img src={photo.dataUrl} alt="" />
                      <span className="photo-thumb-meta">
                        {new Date(photo.createdAt).toLocaleTimeString([], {
                          hour: "2-digit",
                          minute: "2-digit",
                          second: "2-digit"
                        })}
                        {photo.distanceMm > 0
                          ? ` · ${(photo.distanceMm / 1000).toFixed(1)}m`
                          : ""}
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>
          )}
        </main>
      ) : (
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
      )}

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

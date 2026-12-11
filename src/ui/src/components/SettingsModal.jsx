import { useEffect, useState } from "react";
import { DEFAULTS } from "../utils/radarData";

export default function SettingsModal({ open, config, onClose, onSave, onClear }) {
  const [form, setForm] = useState(config);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  useEffect(() => {
    if (open) {
      setForm(config);
      setShowAdvanced(false);
      setShowPassword(false);
    }
  }, [open, config]);

  if (!open) return null;

  const updateField = (key, value) => setForm((prev) => ({ ...prev, [key]: value }));

  const needsAdvancedSetup =
    (form.mode === "mqtt" && !form.mqttUrl.trim()) ||
    (form.mode === "function" && !form.functionUrl.trim()) ||
    (form.mode === "appwrite" &&
      (!form.appwriteEndpoint.trim() ||
        !form.projectId.trim() ||
        !form.databaseId.trim() ||
        !form.tableId.trim()));

  const handleSubmit = (e) => {
    e.preventDefault();
    if (needsAdvancedSetup) {
      setShowAdvanced(true);
      return;
    }
    onSave({
      ...form,
      mqttUrl: form.mqttUrl.trim() || DEFAULTS.mqttUrl,
      mqttUser: form.mqttUser.trim(),
      mqttPass: form.mqttPass,
      mqttDeviceId: form.mqttDeviceId.trim() || DEFAULTS.mqttDeviceId,
      functionUrl: form.functionUrl.trim() || DEFAULTS.functionUrl,
      readSecret: form.readSecret.trim(),
      appwriteEndpoint: form.appwriteEndpoint.trim() || DEFAULTS.appwriteEndpoint,
      projectId: form.projectId.trim() || DEFAULTS.projectId,
      databaseId: form.databaseId.trim() || DEFAULTS.databaseId,
      tableId: form.tableId.trim() || DEFAULTS.tableId,
      deviceId: form.deviceId.trim(),
      pollMs: Number(form.pollMs) || 5000,
      staleSec: Number(form.staleSec) || 75
    });
    onClose();
  };

  const hasSavedCreds = Boolean(config.mqttUser && config.mqttPass);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <form
        className="modal-card"
        onClick={(e) => e.stopPropagation()}
        onSubmit={handleSubmit}
      >
        <div className="modal-header panel-header">
          <div>
            <h2>Connection Settings</h2>
            <p className="modal-subtitle">
              Saved locally on this device ({hasSavedCreds ? "credentials stored" : "not saved yet"})
            </p>
          </div>
          <button className="btn btn-sm btn-ghost" type="button" onClick={onClose}>
            Close
          </button>
        </div>

        <div className="modal-body">
          {form.mode === "mqtt" && (
            <div className="default-creds">
              <label className="field">
                <span>MQTT Username</span>
                <input
                  type="text"
                  required
                  autoComplete="username"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  value={form.mqttUser}
                  onChange={(e) => updateField("mqttUser", e.target.value)}
                  placeholder="HiveMQ Access username"
                />
              </label>

              <label className="field">
                <span>MQTT Password</span>
                <div className="password-wrap">
                  <input
                    type={showPassword ? "text" : "password"}
                    required
                    autoComplete="current-password"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    value={form.mqttPass}
                    onChange={(e) => updateField("mqttPass", e.target.value)}
                    placeholder="HiveMQ Access password"
                  />
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost password-toggle"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? "Hide password" : "Show password"}
                  >
                    {showPassword ? "Hide" : "Show"}
                  </button>
                </div>
              </label>
            </div>
          )}

          {form.mode === "function" && (
            <label className="field">
              <span>Read Secret (optional, if READ_SECRET is set)</span>
              <input
                type="password"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                value={form.readSecret}
                onChange={(e) => updateField("readSecret", e.target.value)}
                placeholder="Leave blank if public read"
              />
            </label>
          )}

          <button
            type="button"
            className="advanced-toggle"
            aria-expanded={showAdvanced}
            onClick={() => setShowAdvanced((prev) => !prev)}
          >
            <span>Advanced Settings</span>
            <span className="advanced-meta">
              {needsAdvancedSetup
                ? "Endpoint setup required"
                : `${form.mode.toUpperCase()} · ${form.mqttDeviceId || DEFAULTS.mqttDeviceId}`}{" "}
              {showAdvanced ? "▲" : "▼"}
            </span>
          </button>

          {showAdvanced && (
            <div className="advanced-panel">
              <label className="field">
                <span>Data Source Mode</span>
                <select value={form.mode} onChange={(e) => updateField("mode", e.target.value)}>
                  <option value="mqtt">HiveMQ On-Demand MQTT (0 Appwrite Calls)</option>
                  <option value="appwrite">Appwrite Realtime WebSocket (0 Function Calls)</option>
                  <option value="function">Appwrite Function API (Smart Poll)</option>
                </select>
              </label>

              {form.mode === "mqtt" && (
                <>
                  <label className="field">
                    <span>HiveMQ TLS WebSocket URL</span>
                    <input
                      type="text"
                      required
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                      value={form.mqttUrl}
                      onChange={(e) => updateField("mqttUrl", e.target.value)}
                      placeholder="wss://.../mqtt"
                    />
                  </label>
                  <label className="field">
                    <span>Target Device ID</span>
                    <input
                      type="text"
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                      value={form.mqttDeviceId}
                      onChange={(e) => updateField("mqttDeviceId", e.target.value)}
                      placeholder="radar_1"
                    />
                  </label>
                  <label className="field">
                    <span>Push Backend URL (optional, for closed-app alerts)</span>
                    <input
                      type="url"
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                      value={form.functionUrl}
                      onChange={(e) => updateField("functionUrl", e.target.value)}
                      placeholder="https://your-function.appwrite.run"
                    />
                  </label>
                </>
              )}

              {form.mode === "function" && (
                <label className="field">
                  <span>Function Rows Endpoint</span>
                  <input
                    type="url"
                    required
                    autoCapitalize="none"
                    autoCorrect="off"
                    value={form.functionUrl}
                    onChange={(e) => updateField("functionUrl", e.target.value)}
                    placeholder="https://your-function.appwrite.run/rows"
                  />
                </label>
              )}

              {form.mode === "appwrite" && (
                <>
                  <label className="field">
                    <span>Appwrite Endpoint</span>
                    <input
                      type="url"
                      autoCapitalize="none"
                      autoCorrect="off"
                      value={form.appwriteEndpoint}
                      onChange={(e) => updateField("appwriteEndpoint", e.target.value)}
                    />
                  </label>
                  <label className="field">
                    <span>Project ID</span>
                    <input
                      type="text"
                      autoCapitalize="none"
                      autoCorrect="off"
                      value={form.projectId}
                      onChange={(e) => updateField("projectId", e.target.value)}
                    />
                  </label>
                  <label className="field">
                    <span>Database ID</span>
                    <input
                      type="text"
                      autoCapitalize="none"
                      autoCorrect="off"
                      value={form.databaseId}
                      onChange={(e) => updateField("databaseId", e.target.value)}
                    />
                  </label>
                  <label className="field">
                    <span>Table ID</span>
                    <input
                      type="text"
                      autoCapitalize="none"
                      autoCorrect="off"
                      value={form.tableId}
                      onChange={(e) => updateField("tableId", e.target.value)}
                    />
                  </label>
                </>
              )}

              <div className="field-row">
                <label className="field">
                  <span>Device Filter (optional)</span>
                  <input
                    type="text"
                    autoCapitalize="none"
                    autoCorrect="off"
                    value={form.deviceId}
                    onChange={(e) => updateField("deviceId", e.target.value)}
                    placeholder="radar_1"
                  />
                </label>
                <label className="field">
                  <span>{form.mode === "function" ? "Poll Interval" : "Fallback Refresh"}</span>
                  <select
                    value={form.pollMs}
                    onChange={(e) => updateField("pollMs", Number(e.target.value))}
                    disabled={form.mode !== "function"}
                  >
                    <option value={2000}>2 seconds</option>
                    <option value={5000}>5 seconds</option>
                    <option value={10000}>10 seconds</option>
                    <option value={30000}>30 seconds</option>
                  </select>
                </label>
              </div>

              <label className="field">
                <span>Stale Target Timeout</span>
                <select
                  value={form.staleSec}
                  onChange={(e) => updateField("staleSec", Number(e.target.value))}
                >
                  <option value={15}>15 seconds</option>
                  <option value={30}>30 seconds</option>
                  <option value={75}>75 seconds (60s heartbeat)</option>
                  <option value={300}>5 minutes</option>
                </select>
              </label>

              <div className="advanced-actions">
                <button
                  className="btn btn-sm btn-ghost"
                  type="button"
                  onClick={() => setForm({ ...DEFAULTS })}
                >
                  Reset Defaults
                </button>
                <button
                  className="btn btn-sm btn-danger"
                  type="button"
                  onClick={() => {
                    const cleared = onClear?.() || { ...DEFAULTS };
                    setForm(cleared);
                  }}
                >
                  Clear Local Storage
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="modal-actions">
          <button className="btn btn-ghost" type="button" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-accent" type="submit">
            Save &amp; Connect
          </button>
        </div>
      </form>
    </div>
  );
}

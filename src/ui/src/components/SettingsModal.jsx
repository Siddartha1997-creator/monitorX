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

  const needsAdvancedSetup = !form.mqttUrl.trim();

  const handleSubmit = (e) => {
    e.preventDefault();
    if (needsAdvancedSetup) {
      setShowAdvanced(true);
      return;
    }
    onSave({
      ...form,
      mode: "mqtt",
      mqttUrl: form.mqttUrl.trim() || DEFAULTS.mqttUrl,
      mqttUser: form.mqttUser.trim(),
      mqttPass: form.mqttPass,
      mqttDeviceId: form.mqttDeviceId.trim() || DEFAULTS.mqttDeviceId,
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
                : `MQTT · ${form.mqttDeviceId || DEFAULTS.mqttDeviceId}`}{" "}
              {showAdvanced ? "▲" : "▼"}
            </span>
          </button>

          {showAdvanced && (
            <div className="advanced-panel">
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

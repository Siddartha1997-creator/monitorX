import { useEffect, useState } from "react";
import { DEFAULTS } from "../utils/radarData";

export default function SettingsModal({ open, config, onClose, onSave }) {
  const [form, setForm] = useState(config);

  useEffect(() => {
    if (open) setForm(config);
  }, [open, config]);

  if (!open) return null;

  const updateField = (key, value) => setForm((prev) => ({ ...prev, [key]: value }));

  const handleSubmit = (e) => {
    e.preventDefault();
    onSave({
      ...form,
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

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <form
        className="modal-card"
        onClick={(e) => e.stopPropagation()}
        onSubmit={handleSubmit}
      >
        <div className="panel-header">
          <h2>Connection Settings</h2>
          <button className="btn btn-sm btn-ghost" type="button" onClick={onClose}>
            Close
          </button>
        </div>

        <label className="field">
          <span>Data Source Mode</span>
          <select value={form.mode} onChange={(e) => updateField("mode", e.target.value)}>
            <option value="function">Appwrite Function API (Smart Poll)</option>
            <option value="appwrite">Appwrite Realtime WebSocket (0 Function Calls)</option>
          </select>
        </label>

        {form.mode === "function" ? (
          <>
            <label className="field">
              <span>Function Rows Endpoint</span>
              <input
                type="url"
                required
                value={form.functionUrl}
                onChange={(e) => updateField("functionUrl", e.target.value)}
                placeholder="https://monitorx.sgp.appwrite.run/rows"
              />
            </label>
            <label className="field">
              <span>Read Secret (optional, if READ_SECRET is set)</span>
              <input
                type="password"
                value={form.readSecret}
                onChange={(e) => updateField("readSecret", e.target.value)}
                placeholder="Leave blank if public read"
              />
            </label>
          </>
        ) : (
          <>
            <label className="field">
              <span>Appwrite Endpoint</span>
              <input
                type="url"
                value={form.appwriteEndpoint}
                onChange={(e) => updateField("appwriteEndpoint", e.target.value)}
              />
            </label>
            <label className="field">
              <span>Project ID</span>
              <input
                type="text"
                value={form.projectId}
                onChange={(e) => updateField("projectId", e.target.value)}
              />
            </label>
            <label className="field">
              <span>Database ID</span>
              <input
                type="text"
                value={form.databaseId}
                onChange={(e) => updateField("databaseId", e.target.value)}
              />
            </label>
            <label className="field">
              <span>Table ID</span>
              <input
                type="text"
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
              value={form.deviceId}
              onChange={(e) => updateField("deviceId", e.target.value)}
              placeholder="radar_1"
            />
          </label>
          <label className="field">
            <span>{form.mode === "appwrite" ? "Fallback Refresh" : "Poll Interval"}</span>
            <select
              value={form.pollMs}
              onChange={(e) => updateField("pollMs", Number(e.target.value))}
              disabled={form.mode === "appwrite"}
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

        <div className="modal-actions">
          <button
            className="btn btn-ghost"
            type="button"
            onClick={() => setForm({ ...DEFAULTS })}
          >
            Reset Defaults
          </button>
          <button className="btn btn-accent" type="submit">
            Save &amp; Connect
          </button>
        </div>
      </form>
    </div>
  );
}

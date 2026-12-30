import { useEffect, useState } from "react";
import { DEFAULTS } from "../utils/radarData";
import { JsonForm, Modal } from "./common";

const RADAR_CREDS_SCHEMA = {
  layout: "stack",
  className: "default-creds",
  fields: [
    {
      name: "mqttUser",
      label: "MQTT Username",
      type: "text",
      required: true,
      autoComplete: "username",
      autoCapitalize: "none",
      autoCorrect: "off",
      spellCheck: false,
      placeholder: "HiveMQ Access username"
    },
    {
      name: "mqttPass",
      label: "MQTT Password",
      type: "password",
      required: true,
      showToggle: true,
      toggleWrapClassName: "password-wrap",
      toggleBtnClassName: "password-toggle",
      autoComplete: "current-password",
      autoCapitalize: "none",
      autoCorrect: "off",
      spellCheck: false,
      placeholder: "HiveMQ Access password"
    }
  ]
};

const RADAR_ADVANCED_SCHEMA = {
  layout: "stack",
  className: "advanced-panel",
  fields: [
    {
      name: "mqttUrl",
      label: "HiveMQ TLS WebSocket URL",
      type: "text",
      required: true,
      autoCapitalize: "none",
      autoCorrect: "off",
      spellCheck: false,
      placeholder: "wss://.../mqtt"
    },
    {
      name: "mqttDeviceId",
      label: "Target Device ID",
      type: "text",
      autoCapitalize: "none",
      autoCorrect: "off",
      spellCheck: false,
      placeholder: "radar_1"
    },
    {
      name: "staleSec",
      label: "Stale Target Timeout",
      type: "select",
      parse: Number,
      options: [
        { value: 15, label: "15 seconds" },
        { value: 30, label: "30 seconds" },
        { value: 75, label: "75 seconds (60s heartbeat)" },
        { value: 300, label: "5 minutes" }
      ]
    }
  ]
};

export default function SettingsModal({ open, config, onClose, onSave, onClear }) {
  const [form, setForm] = useState(config);
  const [showAdvanced, setShowAdvanced] = useState(false);

  useEffect(() => {
    if (open) {
      setForm(config);
      setShowAdvanced(false);
    }
  }, [open, config]);

  if (!open) return null;

  const needsAdvancedSetup = !form.mqttUrl.trim();
  const hasSavedCreds = Boolean(config.mqttUser && config.mqttPass);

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

  return (
    <Modal
      open={open}
      asForm
      onSubmit={handleSubmit}
      onClose={onClose}
      title="Connection Settings"
      subtitle={`Saved locally on this device (${
        hasSavedCreds ? "credentials stored" : "not saved yet"
      })`}
      footer={
        <div className="modal-actions">
          <button className="btn btn-ghost" type="button" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-accent" type="submit">
            Save &amp; Connect
          </button>
        </div>
      }
    >
      <JsonForm asDiv schema={RADAR_CREDS_SCHEMA} values={form} onChange={setForm} />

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
        <JsonForm
          asDiv
          schema={RADAR_ADVANCED_SCHEMA}
          values={form}
          onChange={setForm}
          footer={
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
          }
        />
      )}
    </Modal>
  );
}

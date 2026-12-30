import { JsonForm, Modal } from "../../components/common";
import { COLDCHAIN_DEFAULTS, syncColdChainTables } from "../../utils/coldChainApi";
import { buildBackendSettingsSchema } from "../schemas/formSchemas";

export default function BackendSettingsModal({
  open,
  onClose,
  cfgDraft,
  setCfgDraft,
  onSave,
  onToast,
  onError
}) {
  if (!open) return null;

  const schema = buildBackendSettingsSchema();

  return (
    <Modal
      open={open}
      title="ThermaRex Backend Settings"
      subtitle="Connect to your Appwrite Function or toggle Local Sandbox"
      onClose={onClose}
    >
      <JsonForm
        schema={schema}
        values={cfgDraft}
        onChange={setCfgDraft}
        onSubmit={onSave}
        footer={
          <>
            <div className="advanced-actions">
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={async () => {
                  try {
                    await syncColdChainTables(cfgDraft);
                    onToast("ThermaRex Appwrite tables & columns synced!");
                  } catch (err) {
                    onError(err.message || "Schema sync failed");
                  }
                }}
              >
                Sync Appwrite Tables
              </button>
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={() => setCfgDraft({ ...COLDCHAIN_DEFAULTS })}
              >
                Reset Defaults
              </button>
            </div>
            <div className="modal-actions" style={{ padding: "12px 0 0", borderTop: "1px solid var(--border-subtle)" }}>
              <button type="button" className="btn btn-ghost" onClick={onClose}>
                Cancel
              </button>
              <button type="submit" className="btn btn-accent">
                Save &amp; Sync
              </button>
            </div>
          </>
        }
      />
    </Modal>
  );
}

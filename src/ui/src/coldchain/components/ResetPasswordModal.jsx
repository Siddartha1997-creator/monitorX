import { JsonForm, Modal } from "../../components/common";
import { buildResetPasswordSchema } from "../schemas/formSchemas";

export default function ResetPasswordModal({
  user,
  onClose,
  values,
  onChange,
  onSubmit,
  busyAction
}) {
  if (!user) return null;

  const schema = buildResetPasswordSchema();

  return (
    <Modal
      open={Boolean(user)}
      title="Reset Password"
      subtitle={`Set a new password for ${user.name} (${user.email})`}
      onClose={onClose}
    >
      <JsonForm
        schema={schema}
        values={values}
        onChange={onChange}
        onSubmit={onSubmit}
        footer={
          <div className="modal-actions" style={{ padding: "12px 0 0", borderTop: "1px solid var(--border-subtle)" }}>
            <button type="button" className="btn btn-ghost" onClick={onClose}>
              Cancel
            </button>
            <button
              type="submit"
              className="btn btn-accent"
              disabled={busyAction === "reset-pw"}
            >
              {busyAction === "reset-pw" ? "Saving..." : "Save Password"}
            </button>
          </div>
        }
      />
    </Modal>
  );
}

import { JsonForm, Modal } from "../../components/common";
import { buildAuthModalFormSchema } from "../schemas/formSchemas";

export default function AuthModal({
  open,
  onClose,
  authMode,
  setAuthMode,
  authForm,
  setAuthForm,
  onSubmit,
  busyAction
}) {
  if (!open) return null;

  const schema = buildAuthModalFormSchema({ authMode });

  return (
    <Modal
      open={open}
      title={authMode === "login" ? "Sign In" : "Create Account"}
      subtitle="Access your ThermaRex organization dashboard"
      onClose={onClose}
    >
      <div className="cc-auth-tabs">
        <button
          type="button"
          className={`cc-auth-tab ${authMode === "login" ? "active" : ""}`}
          onClick={() => setAuthMode("login")}
        >
          Sign In
        </button>
        <button
          type="button"
          className={`cc-auth-tab ${authMode === "register" ? "active" : ""}`}
          onClick={() => setAuthMode("register")}
        >
          Register Account
        </button>
      </div>

      <JsonForm
        schema={schema}
        values={authForm}
        onChange={setAuthForm}
        onSubmit={onSubmit}
        footer={
          <div className="modal-actions" style={{ padding: "12px 0 0", borderTop: "1px solid var(--border-subtle)" }}>
            <button type="button" className="btn btn-ghost" onClick={onClose}>
              Cancel
            </button>
            <button
              type="submit"
              className="btn btn-accent"
              disabled={busyAction === "auth"}
            >
              {busyAction === "auth"
                ? "Please wait..."
                : authMode === "login"
                  ? "Sign In"
                  : "Create Account"}
            </button>
          </div>
        }
      />
    </Modal>
  );
}

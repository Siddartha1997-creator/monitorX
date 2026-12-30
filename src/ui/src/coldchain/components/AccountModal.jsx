import { JsonForm, Modal } from "../../components/common";
import { USER_ROLES } from "../../utils/coldChainApi";
import { buildPasswordFormSchema, buildProfileFormSchema } from "../schemas/formSchemas";

export default function AccountModal({
  open,
  onClose,
  activeUser,
  effectiveRole,
  activeOrg,
  activeEntity,
  overview,
  profileForm,
  setProfileForm,
  pwForm,
  setPwForm,
  busyAction,
  onProfileSave,
  onPasswordChange,
  onSignOut
}) {
  if (!open || !activeUser) return null;

  const subtitle = `${activeUser.email} · ${
    USER_ROLES[effectiveRole]?.label || effectiveRole
  }${activeOrg ? ` · ${activeOrg.name}` : ""}${activeEntity ? ` · ${activeEntity.name}` : ""}`;

  const profileSchema = buildProfileFormSchema();
  const passwordSchema = buildPasswordFormSchema();

  return (
    <Modal
      open={open}
      wide
      title="Account & Linked Hardware"
      subtitle={subtitle}
      onClose={onClose}
    >
      <div className="cc-dev-callout">
        <strong>Linked Hardware Summary</strong>
        <span>
          Bridges assigned to you:{" "}
          <strong>
            {overview.masters.filter((m) => m.user_id === activeUser.$id).length}
          </strong>{" "}
          · Beacons assigned to you:{" "}
          <strong>
            {overview.beacons.filter((b) => b.user_id === activeUser.$id).length}
          </strong>
        </span>
      </div>

      <JsonForm
        schema={profileSchema}
        values={profileForm}
        onChange={setProfileForm}
        onSubmit={onProfileSave}
        header={<strong style={{ fontSize: "0.86rem" }}>Profile Details</strong>}
        submitLabel={busyAction === "profile" ? "Saving..." : "Update Profile"}
        submitDisabled={busyAction === "profile"}
        submitClassName="btn btn-sm btn-accent"
      />

      <div style={{ paddingTop: "10px", borderTop: "1px solid var(--border-subtle)" }}>
        <JsonForm
          schema={passwordSchema}
          values={pwForm}
          onChange={setPwForm}
          onSubmit={onPasswordChange}
          header={<strong style={{ fontSize: "0.86rem" }}>Change Password</strong>}
          footer={
            <div className="cc-flow-actions">
              <button
                type="button"
                className="btn btn-sm btn-danger"
                onClick={() => {
                  onClose();
                  onSignOut();
                }}
              >
                Sign Out
              </button>
              <button
                type="submit"
                className="btn btn-sm btn-accent"
                disabled={busyAction === "password"}
              >
                {busyAction === "password" ? "Updating..." : "Update Password"}
              </button>
            </div>
          }
        />
      </div>
    </Modal>
  );
}

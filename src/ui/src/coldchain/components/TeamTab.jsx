import { JsonForm } from "../../components/common";
import { USER_ROLES, normalizeRole } from "../../utils/coldChainApi";
import { buildTeamUserFormSchema } from "../schemas/formSchemas";

export default function TeamTab({
  overview,
  config,
  activeUser,
  isDeveloper,
  isAdmin,
  isSupervisor,
  orgMap,
  entityMap,
  teamForm,
  setTeamForm,
  busyAction,
  onCreateTeamUser,
  onDeleteTeamUser,
  onOpenResetPassword
}) {
  const schema = buildTeamUserFormSchema({
    isDeveloper,
    isAdmin,
    isSupervisor,
    orgs: overview.orgs,
    entities: overview.entities,
    scopedOrgId: overview.scoped_org_id,
    activeOrgId: config.activeOrgId
  });

  const formValues = {
    ...teamForm,
    role: isSupervisor ? "user" : teamForm.role,
    org_id: teamForm.org_id || config.activeOrgId || ""
  };

  return (
    <section className="card">
      <div className="panel-header">
        <div>
          <h2>Team &amp; Role Access</h2>
          <span className="muted">
            Assign Org Admins (full org), Supervisors (entity-locked), or Users
          </span>
        </div>
      </div>

      <JsonForm
        schema={schema}
        values={formValues}
        onChange={setTeamForm}
        onSubmit={onCreateTeamUser}
        submitLabel={busyAction === "team-user" ? "Creating..." : "+ Add Team Member"}
        submitDisabled={busyAction === "team-user"}
        submitWrapperClassName="field"
      />

      <div className="cc-list">
        {(overview.users || []).map((u) => {
          const uRole = normalizeRole(u.role);
          const linkedBridges = overview.masters.filter((m) => m.user_id === u.$id);
          const linkedBeacons = overview.beacons.filter((b) => b.user_id === u.$id);
          const canDeleteThisUser =
            u.$id !== activeUser?.$id &&
            (isDeveloper ||
              (isAdmin && uRole !== "developer") ||
              (isSupervisor && uRole === "user"));
          const canResetThisUser =
            isDeveloper ||
            (isAdmin && uRole !== "developer") ||
            (isSupervisor && uRole === "user");
          return (
            <div key={u.$id} className="cc-list-item">
              <div>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "8px",
                    flexWrap: "wrap"
                  }}
                >
                  <strong>{u.name}</strong>
                  <span className={`cc-role-badge ${uRole}`}>
                    {USER_ROLES[uRole]?.label || uRole}
                  </span>
                </div>
                <span className="muted" style={{ fontSize: "0.75rem" }}>
                  {u.email}
                  {u.org_id ? ` · Org: ${orgMap[u.org_id]?.name || u.org_id}` : " · Global"}
                  {u.entity_id
                    ? ` · Entity: ${entityMap[u.entity_id]?.name || u.entity_id}`
                    : ""}
                  {` · Linked: ${linkedBridges.length} Bridge${linkedBridges.length === 1 ? "" : "s"}, ${linkedBeacons.length} Beacon${linkedBeacons.length === 1 ? "" : "s"}`}
                </span>
              </div>
              <div className="photo-actions">
                {canResetThisUser && (
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    onClick={() => onOpenResetPassword(u)}
                  >
                    Reset PW
                  </button>
                )}
                {canDeleteThisUser && (
                  <button
                    type="button"
                    className="btn btn-sm btn-danger"
                    onClick={() => onDeleteTeamUser(u.$id)}
                  >
                    Remove
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

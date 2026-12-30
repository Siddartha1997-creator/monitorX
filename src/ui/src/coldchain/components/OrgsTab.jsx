import { JsonForm } from "../../components/common";
import { buildOrgFormSchema } from "../schemas/formSchemas";

export default function OrgsTab({
  overview,
  orgForm,
  setOrgForm,
  busyAction,
  latestOrgCreds,
  onOrgSubmit,
  onOpenOrg,
  onDeleteOrg
}) {
  const schema = buildOrgFormSchema({ layout: "grid", splitRows: false });

  return (
    <section className="card">
      <div className="panel-header">
        <div>
          <h2>Multi-Tenant Organizations</h2>
          <span className="muted">
            Manage customer organizations, GSTIN billing, plans, and scoped x-org-key access
          </span>
        </div>
      </div>

      {!overview.scoped_org_id && (
        <JsonForm
          schema={schema}
          values={orgForm}
          onChange={setOrgForm}
          onSubmit={onOrgSubmit}
          submitLabel={busyAction === "org" ? "Creating..." : "Create Organization"}
          submitDisabled={busyAction === "org"}
          submitWrapperClassName="field"
        />
      )}

      {latestOrgCreds && (
        <div className="cc-code-box">
          {`Org Tenant Created: ${latestOrgCreds.name} (${latestOrgCreds.slug})
org_id: ${latestOrgCreds.$id}
x-org-key: ${latestOrgCreds.api_key}`}
        </div>
      )}

      <div className="cc-list">
        {overview.orgs.map((org) => (
          <div key={org.$id} className="cc-list-item">
            <div>
              <div>
                <strong>{org.name}</strong> ({org.plan_tier || "starter"})
              </div>
              <span className="muted" style={{ fontSize: "0.75rem" }}>
                {org.billing_state || "India"}
                {org.gstin ? ` · GSTIN ${org.gstin}` : ""} · x-org-key: {org.api_key}
              </span>
            </div>
            <div className="photo-actions">
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={() => onOpenOrg(org.$id)}
              >
                Open
              </button>
              {!overview.scoped_org_id && (
                <button
                  type="button"
                  className="btn btn-sm btn-danger"
                  onClick={() => onDeleteOrg(org.$id)}
                >
                  Remove
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

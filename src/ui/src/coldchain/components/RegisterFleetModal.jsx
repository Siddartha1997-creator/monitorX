import { JsonForm, Modal } from "../../components/common";
import {
  buildBeaconFormSchema,
  buildBridgeFormSchema,
  buildEntityFormSchema,
  buildOrgFormSchema
} from "../schemas/formSchemas";

export default function RegisterFleetModal({
  open,
  onClose,
  registerStep,
  setRegisterStep,
  registerCreatingOrg,
  setRegisterCreatingOrg,
  canManageOrgs,
  canManageEntities,
  overview,
  entityMap,
  config,
  orgForm,
  setOrgForm,
  entityForm,
  setEntityForm,
  masterForm,
  setMasterForm,
  beaconForm,
  setBeaconForm,
  latestMasterCreds,
  busyAction,
  onInlineOrgCreate,
  onEntitySubmit,
  onMasterSubmit,
  onBeaconSubmit,
  onViewLive
}) {
  if (!open) return null;

  const handleClose = () => {
    setRegisterCreatingOrg(false);
    onClose();
  };

  const title = registerCreatingOrg ? "Create Organization" : "Register Fleet";
  const subtitle = registerCreatingOrg
    ? "Create an organization and return to Facility / Sensor registration"
    : `Step ${registerStep} of 3 · ${
        registerStep === 1
          ? "Entity (Pharmacy / Cold Storage)"
          : registerStep === 2
            ? "Bridge (BLE Scanner Gateway)"
            : "Beacon (Temperature Sensor)"
      }`;

  const inlineOrgSchema = buildOrgFormSchema({ layout: "stack", splitRows: true });
  const entitySchema = buildEntityFormSchema({
    orgs: overview.orgs,
    scopedOrgId: overview.scoped_org_id,
    canManageOrgs,
    onOpenCreateOrg: () => setRegisterCreatingOrg(true)
  });
  const bridgeSchema = buildBridgeFormSchema({
    entities: overview.entities,
    users: overview.users,
    latestMasterCreds,
    backendUrl: config.backendUrl
  });
  const beaconSchema = buildBeaconFormSchema({
    masters: overview.masters,
    entityMap,
    users: overview.users,
    latestMasterCreds,
    backendUrl: config.backendUrl
  });

  const entityValues = {
    ...entityForm,
    org_id: overview.scoped_org_id || entityForm.org_id || config.activeOrgId || ""
  };

  return (
    <Modal open={open} wide title={title} subtitle={subtitle} onClose={handleClose}>
      {registerCreatingOrg ? (
        <JsonForm
          schema={inlineOrgSchema}
          values={orgForm}
          onChange={setOrgForm}
          onSubmit={onInlineOrgCreate}
          footer={
            <div className="cc-flow-actions">
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => setRegisterCreatingOrg(false)}
              >
                ← Back to Register Facility
              </button>
              <div className="cc-flow-actions-right">
                <button
                  type="submit"
                  className="btn btn-accent"
                  disabled={busyAction === "inline-org"}
                >
                  {busyAction === "inline-org"
                    ? "Creating..."
                    : "Create Organization & Return →"}
                </button>
              </div>
            </div>
          }
        />
      ) : (
        <div className="cc-flow-shell">
          <div className="cc-stepper" role="tablist" aria-label="Registration steps">
            <button
              type="button"
              role="tab"
              aria-selected={registerStep === 1}
              disabled={!canManageEntities}
              className={`cc-stepper-btn ${
                registerStep === 1 ? "active" : overview.entities.length > 0 ? "done" : ""
              }`}
              onClick={() => setRegisterStep(1)}
            >
              <span className="cc-stepper-num">
                {registerStep !== 1 && overview.entities.length > 0 ? "✓" : "1"}
              </span>
              <span className="cc-stepper-copy">
                <strong>Entity</strong>
                <span>{overview.entities.length} saved</span>
              </span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={registerStep === 2}
              disabled={!overview.entities.length}
              className={`cc-stepper-btn ${
                registerStep === 2 ? "active" : overview.masters.length > 0 ? "done" : ""
              }`}
              onClick={() => setRegisterStep(2)}
            >
              <span className="cc-stepper-num">
                {registerStep !== 2 && overview.masters.length > 0 ? "✓" : "2"}
              </span>
              <span className="cc-stepper-copy">
                <strong>Bridge</strong>
                <span>{overview.masters.length} paired</span>
              </span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={registerStep === 3}
              disabled={!overview.masters.length}
              className={`cc-stepper-btn ${
                registerStep === 3 ? "active" : overview.beacons.length > 0 ? "done" : ""
              }`}
              onClick={() => setRegisterStep(3)}
            >
              <span className="cc-stepper-num">
                {registerStep !== 3 && overview.beacons.length > 0 ? "✓" : "3"}
              </span>
              <span className="cc-stepper-copy">
                <strong>Beacon</strong>
                <span>{overview.beacons.length} active</span>
              </span>
            </button>
          </div>

          {registerStep === 1 && (
            <JsonForm
              schema={entitySchema}
              values={entityValues}
              onChange={setEntityForm}
              onSubmit={onEntitySubmit}
              footer={
                <div className="cc-flow-actions">
                  <button type="button" className="btn btn-ghost" onClick={handleClose}>
                    Cancel
                  </button>
                  <div className="cc-flow-actions-right">
                    {overview.entities.length > 0 && (
                      <button
                        type="button"
                        className="btn btn-ghost"
                        onClick={() => setRegisterStep(2)}
                      >
                        Use Existing Entity →
                      </button>
                    )}
                    <button
                      type="submit"
                      className="btn btn-accent"
                      disabled={busyAction === "entity"}
                    >
                      {busyAction === "entity"
                        ? "Saving..."
                        : "Save & Continue to Bridge →"}
                    </button>
                  </div>
                </div>
              }
            />
          )}

          {registerStep === 2 && (
            <JsonForm
              schema={bridgeSchema}
              values={masterForm}
              onChange={setMasterForm}
              onSubmit={onMasterSubmit}
              footer={
                <div className="cc-flow-actions">
                  <button
                    type="button"
                    className="btn btn-ghost"
                    onClick={() =>
                      canManageEntities ? setRegisterStep(1) : handleClose()
                    }
                  >
                    {canManageEntities ? "← Back" : "Cancel"}
                  </button>
                  <div className="cc-flow-actions-right">
                    {overview.masters.length > 0 && (
                      <button
                        type="button"
                        className="btn btn-ghost"
                        onClick={() => setRegisterStep(3)}
                      >
                        Use Existing Bridge →
                      </button>
                    )}
                    <button
                      type="submit"
                      className="btn btn-accent"
                      disabled={busyAction === "master" || !overview.entities.length}
                    >
                      {busyAction === "master"
                        ? "Saving..."
                        : "Save & Continue to Beacon →"}
                    </button>
                  </div>
                </div>
              }
            />
          )}

          {registerStep === 3 && (
            <JsonForm
              schema={beaconSchema}
              values={beaconForm}
              onChange={setBeaconForm}
              onSubmit={onBeaconSubmit}
              footer={
                <div className="cc-flow-actions">
                  <button
                    type="button"
                    className="btn btn-ghost"
                    onClick={() => setRegisterStep(2)}
                  >
                    ← Back
                  </button>
                  <div className="cc-flow-actions-right">
                    <button type="button" className="btn btn-ghost" onClick={onViewLive}>
                      Done · View Live
                    </button>
                    <button
                      type="submit"
                      className="btn btn-accent"
                      disabled={busyAction === "beacon" || !overview.masters.length}
                    >
                      {busyAction === "beacon" ? "Saving..." : "Register Beacon"}
                    </button>
                  </div>
                </div>
              }
            />
          )}
        </div>
      )}
    </Modal>
  );
}

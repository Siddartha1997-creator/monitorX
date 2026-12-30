import { USER_ROLES } from "../../utils/coldChainApi";

export default function FleetDirectoryTab({
  overview,
  activeOrg,
  dirEntityId,
  setDirEntityId,
  dirBridgeId,
  setDirBridgeId,
  orgMap,
  entityMap,
  masterMap,
  userMap,
  canManageEntities,
  canManageDevices,
  busyAction,
  openRegisterModal,
  onAssignBridgeUser,
  onAssignBeaconUser,
  onDeleteRecord
}) {
  const visibleDirEntities = overview.entities;
  const visibleDirBridges = dirEntityId
    ? overview.masters.filter((m) => m.entity_id === dirEntityId)
    : overview.masters;
  const visibleDirBeacons = dirBridgeId
    ? overview.beacons.filter((b) => b.master_id === dirBridgeId)
    : dirEntityId
      ? overview.beacons.filter((b) => b.entity_id === dirEntityId)
      : overview.beacons;

  return (
    <section className="card">
      <div className="panel-header">
        <div>
          <h2>Registered Fleet Directory</h2>
          <span className="muted">
            Linked hierarchy: Organization → Entities → Bridges → Beacons (click any item
            to filter)
          </span>
        </div>
        <div className="photo-actions">
          {(dirEntityId || dirBridgeId) && (
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              onClick={() => {
                setDirEntityId("");
                setDirBridgeId("");
              }}
            >
              Show All
            </button>
          )}
          {canManageDevices && (
            <button
              type="button"
              className="btn btn-sm btn-accent"
              onClick={() =>
                openRegisterModal(canManageEntities ? 1 : 2, {
                  entityId: dirEntityId,
                  bridgeId: dirBridgeId
                })
              }
              aria-label="Add Entity, Bridge, or Beacon"
            >
              + Add to Fleet
            </button>
          )}
        </div>
      </div>

      <div className="cc-hierarchy-trail">
        <span className="cc-crumb-pill">
          Org: <strong>{activeOrg?.name || `All (${overview.orgs.length})`}</strong>
        </span>
        <span>→</span>
        <span className="cc-crumb-pill">
          Entity:{" "}
          <strong>
            {dirEntityId
              ? entityMap[dirEntityId]?.name || dirEntityId
              : `All (${visibleDirEntities.length})`}
          </strong>
        </span>
        <span>→</span>
        <span className="cc-crumb-pill">
          Bridge:{" "}
          <strong>
            {dirBridgeId
              ? masterMap[dirBridgeId]?.name || dirBridgeId
              : `All (${visibleDirBridges.length})`}
          </strong>
        </span>
        <span>→</span>
        <span className="cc-crumb-pill">
          Beacons: <strong>{visibleDirBeacons.length}</strong>
        </span>
      </div>

      <div className="cc-steps-grid">
        <div className="cc-list">
          <div className="cc-list-head">
            <strong>Entities ({visibleDirEntities.length})</strong>
            {canManageEntities && (
              <button
                type="button"
                className="cc-plus-btn"
                title="Register Entity"
                aria-label="Register Entity"
                onClick={() => openRegisterModal(1)}
              >
                +
              </button>
            )}
          </div>
          {!visibleDirEntities.length ? (
            <div className="muted" style={{ fontSize: "0.8rem" }}>
              No entities yet.
            </div>
          ) : (
            visibleDirEntities.map((ent) => {
              const brgCount = overview.masters.filter((m) => m.entity_id === ent.$id).length;
              const isSel = dirEntityId === ent.$id;
              return (
                <div
                  key={ent.$id}
                  className={`cc-list-item selectable ${isSel ? "selected" : ""}`}
                  onClick={() => {
                    const next = isSel ? "" : ent.$id;
                    setDirEntityId(next);
                    setDirBridgeId("");
                  }}
                >
                  <div>
                    <div>{ent.name}</div>
                    <span className="muted" style={{ fontSize: "0.75rem" }}>
                      {orgMap[ent.org_id]?.name || "Direct"} · {brgCount} bridge
                      {brgCount === 1 ? "" : "s"} · {ent.city || "India"}
                    </span>
                  </div>
                  {canManageEntities && (
                    <button
                      type="button"
                      className="btn btn-sm btn-danger"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteRecord("entities", ent.$id);
                      }}
                    >
                      Remove
                    </button>
                  )}
                </div>
              );
            })
          )}
        </div>

        <div className="cc-list">
          <div className="cc-list-head">
            <strong>Bridges ({visibleDirBridges.length})</strong>
            {canManageDevices && (
              <button
                type="button"
                className="cc-plus-btn"
                title="Register Bridge"
                aria-label="Register Bridge"
                disabled={!overview.entities.length}
                onClick={() => openRegisterModal(2, { entityId: dirEntityId })}
              >
                +
              </button>
            )}
          </div>
          {!visibleDirBridges.length ? (
            <div className="muted" style={{ fontSize: "0.8rem" }}>
              {overview.entities.length
                ? "No bridges for this entity. Click + to pair one."
                : "Add an entity first."}
            </div>
          ) : (
            visibleDirBridges.map((mst) => {
              const bcnCount = overview.beacons.filter((b) => b.master_id === mst.$id).length;
              const isSel = dirBridgeId === mst.$id;
              const linkedUser = userMap[mst.user_id];
              return (
                <div
                  key={mst.$id}
                  className={`cc-list-item selectable ${isSel ? "selected" : ""}`}
                  onClick={() => setDirBridgeId(isSel ? "" : mst.$id)}
                >
                  <div>
                    <div>
                      {mst.name} ({mst.device_uid})
                    </div>
                    <span className="muted" style={{ fontSize: "0.75rem" }}>
                      {entityMap[mst.entity_id]?.name || mst.entity_id} · {bcnCount} beacon
                      {bcnCount === 1 ? "" : "s"} · User:{" "}
                      {linkedUser ? linkedUser.name : "Unassigned"}
                    </span>
                  </div>
                  {canManageDevices && (
                    <div className="photo-actions" onClick={(e) => e.stopPropagation()}>
                      <select
                        aria-label={`Link Bridge ${mst.name} to User`}
                        className="cc-inline-select"
                        disabled={busyAction === `assign-brg-${mst.$id}`}
                        value={mst.user_id || ""}
                        onChange={(e) => onAssignBridgeUser(mst.$id, e.target.value)}
                      >
                        <option value="">Unassigned</option>
                        {(overview.users || [])
                          .filter(
                            (u) => !mst.org_id || !u.org_id || u.org_id === mst.org_id
                          )
                          .map((u) => (
                            <option key={u.$id} value={u.$id}>
                              {u.name} ({USER_ROLES[u.role]?.label || u.role})
                            </option>
                          ))}
                      </select>
                      <button
                        type="button"
                        className="btn btn-sm btn-danger"
                        onClick={() => onDeleteRecord("masters", mst.$id)}
                      >
                        Remove
                      </button>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        <div className="cc-list">
          <div className="cc-list-head">
            <strong>Beacons ({visibleDirBeacons.length})</strong>
            {canManageDevices && (
              <button
                type="button"
                className="cc-plus-btn"
                title="Register Beacon"
                aria-label="Register Beacon"
                disabled={!overview.masters.length}
                onClick={() =>
                  openRegisterModal(3, {
                    entityId: dirEntityId,
                    bridgeId: dirBridgeId
                  })
                }
              >
                +
              </button>
            )}
          </div>
          {!visibleDirBeacons.length ? (
            <div className="muted" style={{ fontSize: "0.8rem" }}>
              {overview.masters.length
                ? "No beacons for this Bridge. Click + to add one."
                : "Pair a Bridge first."}
            </div>
          ) : (
            visibleDirBeacons.map((bcn) => {
              const linkedUser = userMap[bcn.user_id];
              return (
                <div key={bcn.$id} className="cc-list-item">
                  <div>
                    <div>
                      {bcn.name} ({bcn.mac_address})
                    </div>
                    <span className="muted" style={{ fontSize: "0.75rem" }}>
                      {masterMap[bcn.master_id]?.device_uid || bcn.master_id} →{" "}
                      {entityMap[bcn.entity_id]?.name || ""} · {bcn.min_temp_c}–
                      {bcn.max_temp_c}°C · User:{" "}
                      {linkedUser ? linkedUser.name : "Unassigned"}
                    </span>
                  </div>
                  {canManageDevices && (
                    <div className="photo-actions">
                      <select
                        aria-label={`Link Beacon ${bcn.name} to User`}
                        className="cc-inline-select"
                        disabled={busyAction === `assign-bcn-${bcn.$id}`}
                        value={bcn.user_id || ""}
                        onChange={(e) => onAssignBeaconUser(bcn.$id, e.target.value)}
                      >
                        <option value="">Unassigned</option>
                        {(overview.users || [])
                          .filter(
                            (u) => !bcn.org_id || !u.org_id || u.org_id === bcn.org_id
                          )
                          .map((u) => (
                            <option key={u.$id} value={u.$id}>
                              {u.name} ({USER_ROLES[u.role]?.label || u.role})
                            </option>
                          ))}
                      </select>
                      <button
                        type="button"
                        className="btn btn-sm btn-danger"
                        onClick={() => onDeleteRecord("beacons", bcn.$id)}
                      >
                        Remove
                      </button>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </section>
  );
}

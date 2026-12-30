import { USER_ROLES, formatIstTime, getRssiQuality } from "../../utils/coldChainApi";

export default function LiveMonitorTab({
  overview,
  visibleBeacons,
  selectedEntityId,
  setSelectedEntityId,
  selectedUserId,
  setSelectedUserId,
  canManageUsers,
  effectiveRole,
  entityMap,
  masterMap,
  userMap,
  canTriggerTelemetry,
  busyAction,
  onSimulatePing
}) {
  return (
    <section className="card">
      <div className="panel-header">
        <div>
          <h2>Live Beacon Zones</h2>
          <span className="muted">
            Real-time readings reported by Bridges in India (IST)
          </span>
        </div>
        <div className="photo-actions">
          <select
            value={selectedEntityId}
            onChange={(e) => setSelectedEntityId(e.target.value)}
            style={{
              background: "var(--input-bg)",
              color: "var(--text)",
              border: "1px solid var(--border-subtle)",
              borderRadius: "10px",
              padding: "7px 10px"
            }}
          >
            <option value="">All Entities ({overview.entities.length})</option>
            {overview.entities.map((ent) => (
              <option key={ent.$id} value={ent.$id}>
                {ent.name} {ent.city ? `(${ent.city})` : ""}
              </option>
            ))}
          </select>
          {canManageUsers && (overview.users || []).length > 0 && (
            <select
              aria-label="Filter by User"
              value={selectedUserId}
              onChange={(e) => setSelectedUserId(e.target.value)}
              style={{
                background: "var(--input-bg)",
                color: "var(--text)",
                border: "1px solid var(--border-subtle)",
                borderRadius: "10px",
                padding: "7px 10px"
              }}
            >
              <option value="">All Users ({(overview.users || []).length})</option>
              {(overview.users || []).map((u) => (
                <option key={u.$id} value={u.$id}>
                  {u.name} ({USER_ROLES[u.role]?.label || u.role})
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      {!visibleBeacons.length ? (
        <div className="photo-empty">
          <p>
            {effectiveRole === "user"
              ? "No Bridges or Beacons linked to your account yet."
              : "No temperature beacons registered yet."}
          </p>
          <span className="muted">
            {effectiveRole === "user"
              ? "Ask your Admin or Supervisor to link a Bridge or Beacon to your user account."
              : "Click Register Fleet to add an Entity → Bridge → Beacon."}
          </span>
        </div>
      ) : (
        <div className="cc-beacon-grid">
          {visibleBeacons.map((beacon) => {
            const ent = entityMap[beacon.entity_id];
            const mst = masterMap[beacon.master_id];
            const state = beacon.alert_state || "offline";
            const minAllowed = Number(beacon.min_temp_c ?? 2);
            const maxAllowed = Number(beacon.max_temp_c ?? 8);
            const hasTemp =
              beacon.last_temp_c !== null && beacon.last_temp_c !== undefined;
            const tempVal = hasTemp ? Number(beacon.last_temp_c) : null;
            const isHot = hasTemp ? tempVal > maxAllowed : state === "high";
            const isTooCold = hasTemp ? tempVal < minAllowed : state === "low";
            const isExcursion = isHot || isTooCold;
            const thermalTone = !hasTemp
              ? state === "high"
                ? "temp-hot"
                : state === "low"
                  ? "temp-cold"
                  : "temp-offline"
              : isHot
                ? "temp-hot"
                : "temp-cold";

            return (
              <article
                key={beacon.$id}
                className={`cc-beacon-card ${thermalTone} ${
                  isExcursion ? "excursion" : ""
                }`}
              >
                <div className="cc-beacon-head">
                  <div>
                    <strong>{beacon.name}</strong>
                    <div className="muted" style={{ fontSize: "0.78rem" }}>
                      {beacon.zone_name || "Cold Zone"} · {beacon.mac_address}
                    </div>
                  </div>
                  <span
                    className={`pill ${
                      thermalTone === "temp-hot"
                        ? "pill-hot"
                        : thermalTone === "temp-cold"
                          ? "pill-cold"
                          : "pill-muted"
                    }`}
                  >
                    {!hasTemp && state === "offline"
                      ? "OFFLINE"
                      : isHot
                        ? "HOT · HIGH"
                        : isTooCold
                          ? "COLD · LOW"
                          : "COLD · OK"}
                  </span>
                </div>

                <div className={`cc-temp-big ${thermalTone}`}>
                  {hasTemp ? `${tempVal.toFixed(2)} °C` : "-- °C"}
                </div>

                <div className="cc-meta-row">
                  <span>
                    Allowed: {beacon.min_temp_c ?? 2}°C to {beacon.max_temp_c ?? 8}°C
                  </span>
                  <span>
                    RH:{" "}
                    {beacon.last_humidity !== null && beacon.last_humidity !== undefined
                      ? `${beacon.last_humidity}%`
                      : "--"}
                  </span>
                </div>

                <div className="cc-meta-row">
                  <span>
                    Entity: <strong>{ent?.name || "Unknown"}</strong>
                    {ent?.city ? ` (${ent.city})` : ""}
                  </span>
                </div>

                <div className="cc-meta-row">
                  <span>Bridge: {mst?.device_uid || beacon.master_id}</span>
                  <span>
                    BLE:{" "}
                    {beacon.last_rssi
                      ? `${beacon.last_rssi} dBm (${getRssiQuality(beacon.last_rssi)})`
                      : "--"}
                  </span>
                </div>

                <div className="cc-meta-row">
                  <span>
                    Linked User:{" "}
                    <strong>
                      {userMap[beacon.user_id || mst?.user_id]?.name || "Unassigned"}
                    </strong>
                  </span>
                  <span>Last seen: {formatIstTime(beacon.last_seen_at)}</span>
                </div>

                {canTriggerTelemetry && (
                  <div className="photo-actions">
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      disabled={busyAction === `ping-${beacon.$id}`}
                      onClick={() => onSimulatePing(beacon, false)}
                    >
                      Test Normal
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-danger"
                      disabled={busyAction === `ping-${beacon.$id}`}
                      onClick={() => onSimulatePing(beacon, true)}
                    >
                      Test Excursion
                    </button>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}

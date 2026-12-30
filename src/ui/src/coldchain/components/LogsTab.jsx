import { formatIstTime } from "../../utils/coldChainApi";

export default function LogsTab({
  visibleLogs,
  entityMap,
  masterMap,
  beaconMap,
  onExportCsv
}) {
  return (
    <section className="card">
      <div className="panel-header">
        <div>
          <h2>Temperature Audit Logs</h2>
          <span className="muted">
            Latest Beacon readings (IST) for CDSCO / Drug Inspector compliance
          </span>
        </div>
        <div className="photo-actions">
          <button
            type="button"
            className="btn btn-sm btn-accent"
            disabled={!visibleLogs.length}
            onClick={onExportCsv}
          >
            Export CSV
          </button>
        </div>
      </div>

      {!visibleLogs.length ? (
        <div className="photo-empty">
          <p>No temperature logs recorded yet.</p>
          <span className="muted">
            Use Test Normal / Test Excursion on any beacon card or point your Bridge to{" "}
            <code>/coldchain/telemetry</code>.
          </span>
        </div>
      ) : (
        <div className="cc-table-wrap">
          <table className="cc-table">
            <thead>
              <tr>
                <th>Time (IST)</th>
                <th>Entity</th>
                <th>Bridge UID</th>
                <th>Beacon</th>
                <th>Temp</th>
                <th>Humidity</th>
                <th>RSSI</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {visibleLogs.map((log) => (
                <tr key={log.$id}>
                  <td>{formatIstTime(log.recorded_at)}</td>
                  <td>{entityMap[log.entity_id]?.name || log.entity_id}</td>
                  <td>{masterMap[log.master_id]?.device_uid || log.master_id}</td>
                  <td>
                    {beaconMap[log.beacon_id]?.name || log.mac_address || log.beacon_id}
                  </td>
                  <td>
                    <strong>{Number(log.temperature_c).toFixed(2)} °C</strong>
                  </td>
                  <td>
                    {log.humidity !== null && log.humidity !== undefined
                      ? `${log.humidity}%`
                      : "--"}
                  </td>
                  <td>{log.rssi ? `${log.rssi} dBm` : "--"}</td>
                  <td>
                    <span className={`pill ${log.in_range ? "pill-live" : "pill-detected"}`}>
                      {log.in_range ? "IN RANGE" : "EXCURSION"}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

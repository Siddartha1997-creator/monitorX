import { formatIstTime, getRssiQuality } from "../../utils/coldChainApi";

export default function AnalyticsTab({
  visibleLogs,
  visibleBeacons,
  entityMap,
  analyticsBeaconId,
  setAnalyticsBeaconId
}) {
  const totalReadings = visibleLogs.length;
  const compliantCount = visibleLogs.filter((l) => l.in_range).length;
  const compliancePct = totalReadings
    ? ((compliantCount / totalReadings) * 100).toFixed(1)
    : "--";
  const excursionTotal = totalReadings - compliantCount;
  const temps = visibleLogs
    .map((l) => Number(l.temperature_c))
    .filter((v) => Number.isFinite(v));
  const avgTemp = temps.length
    ? (temps.reduce((a, b) => a + b, 0) / temps.length).toFixed(2)
    : "--";
  const minObsTemp = temps.length ? Math.min(...temps).toFixed(2) : "--";
  const maxObsTemp = temps.length ? Math.max(...temps).toFixed(2) : "--";
  const rssis = visibleLogs
    .map((l) => Number(l.rssi))
    .filter((v) => Number.isFinite(v) && v !== 0);
  const avgRssi = rssis.length
    ? Math.round(rssis.reduce((a, b) => a + b, 0) / rssis.length)
    : null;

  const chosenBeacon =
    visibleBeacons.find((b) => b.$id === analyticsBeaconId) || visibleBeacons[0] || null;
  const chartPoints = chosenBeacon
    ? visibleLogs
        .filter((l) => l.beacon_id === chosenBeacon.$id)
        .slice(0, 36)
        .reverse()
    : [];
  const chartTemps = chartPoints.map((p) => Number(p.temperature_c));
  const safeMin = Number(chosenBeacon?.min_temp_c ?? 2);
  const safeMax = Number(chosenBeacon?.max_temp_c ?? 8);
  const yMin = chartTemps.length ? Math.min(safeMin, ...chartTemps) - 1.5 : safeMin - 2;
  const yMax = chartTemps.length ? Math.max(safeMax, ...chartTemps) + 1.5 : safeMax + 2;
  const ySpan = Math.max(1, yMax - yMin);
  const W = 720;
  const H = 200;
  const padX = 44;
  const padY = 16;
  const plotW = W - padX * 2;
  const plotH = H - padY * 2;
  const toX = (idx) =>
    chartPoints.length <= 1
      ? padX + plotW / 2
      : padX + (idx / (chartPoints.length - 1)) * plotW;
  const toY = (val) => padY + ((yMax - val) / ySpan) * plotH;
  const safeTopY = toY(safeMax);
  const safeBotY = toY(safeMin);
  const polyPoints = chartPoints
    .map((p, idx) => `${toX(idx).toFixed(1)},${toY(Number(p.temperature_c)).toFixed(1)}`)
    .join(" ");

  const beaconStats = visibleBeacons.map((bcn) => {
    const bLogs = visibleLogs.filter((l) => l.beacon_id === bcn.$id);
    const bTemps = bLogs.map((l) => Number(l.temperature_c)).filter(Number.isFinite);
    const bRssis = bLogs
      .map((l) => Number(l.rssi))
      .filter((v) => Number.isFinite(v) && v !== 0);
    const bOk = bLogs.filter((l) => l.in_range).length;
    const pct = bLogs.length ? (bOk / bLogs.length) * 100 : null;
    return {
      beacon: bcn,
      entity: entityMap[bcn.entity_id],
      count: bLogs.length,
      excursions: bLogs.length - bOk,
      pct,
      min: bTemps.length ? Math.min(...bTemps).toFixed(2) : "--",
      avg: bTemps.length
        ? (bTemps.reduce((a, b) => a + b, 0) / bTemps.length).toFixed(2)
        : "--",
      max: bTemps.length ? Math.max(...bTemps).toFixed(2) : "--",
      avgRssi: bRssis.length
        ? Math.round(bRssis.reduce((a, b) => a + b, 0) / bRssis.length)
        : null
    };
  });

  return (
    <>
      <section className="cc-kpi-grid">
        <div className="cc-kpi-card">
          <span className="cc-kpi-label">Compliance SLA</span>
          <strong
            className={`cc-kpi-value ${
              compliancePct !== "--" && Number(compliancePct) < 95 ? "alert" : "ok"
            }`}
          >
            {compliancePct === "--" ? "--" : `${compliancePct}%`}
          </strong>
        </div>
        <div className="cc-kpi-card">
          <span className="cc-kpi-label">Readings · Excursions</span>
          <strong className="cc-kpi-value">
            {totalReadings} ·{" "}
            <span style={{ color: excursionTotal > 0 ? "var(--danger)" : "inherit" }}>
              {excursionTotal}
            </span>
          </strong>
        </div>
        <div className="cc-kpi-card">
          <span className="cc-kpi-label">Avg / Min–Max °C</span>
          <strong className="cc-kpi-value" style={{ fontSize: "1.1rem" }}>
            {avgTemp === "--" ? "--" : `${avgTemp}°`} ({minObsTemp}..{maxObsTemp})
          </strong>
        </div>
        <div className="cc-kpi-card">
          <span className="cc-kpi-label">Avg BLE Signal</span>
          <strong className="cc-kpi-value" style={{ fontSize: "1.15rem" }}>
            {avgRssi !== null ? `${avgRssi} dBm (${getRssiQuality(avgRssi)})` : "--"}
          </strong>
        </div>
      </section>

      <section className="card">
        <div className="panel-header">
          <div>
            <h2>Temperature Trend &amp; Threshold Band</h2>
            <span className="muted">
              Latest {chartPoints.length} readings for{" "}
              {chosenBeacon ? `${chosenBeacon.name} (${safeMin}–${safeMax} °C)` : "Beacon"}
            </span>
          </div>
          <div className="photo-actions">
            <select
              aria-label="Select Beacon for Trend Chart"
              value={chosenBeacon?.$id || ""}
              onChange={(e) => setAnalyticsBeaconId(e.target.value)}
              style={{
                background: "var(--input-bg)",
                color: "var(--text)",
                border: "1px solid var(--border-subtle)",
                borderRadius: "10px",
                padding: "7px 10px"
              }}
            >
              {visibleBeacons.map((b) => (
                <option key={b.$id} value={b.$id}>
                  {b.name} ({b.min_temp_c}–{b.max_temp_c}°C)
                </option>
              ))}
            </select>
          </div>
        </div>

        {!chosenBeacon || !chartPoints.length ? (
          <div className="photo-empty">
            <p>No readings available for trend charting yet.</p>
            <span className="muted">
              Click Test Normal / Test Excursion on any Beacon card or send telemetry from a
              Bridge.
            </span>
          </div>
        ) : (
          <div className="cc-chart-box">
            <svg
              viewBox={`0 0 ${W} ${H}`}
              className="cc-chart-svg"
              role="img"
              aria-label="Beacon temperature trend chart"
            >
              <rect
                x={padX}
                y={safeTopY}
                width={plotW}
                height={Math.max(2, safeBotY - safeTopY)}
                fill="rgba(47, 114, 92, 0.14)"
              />
              <line
                x1={padX}
                x2={W - padX}
                y1={safeTopY}
                y2={safeTopY}
                stroke="var(--accent)"
                strokeDasharray="4 4"
                strokeWidth="1.2"
              />
              <line
                x1={padX}
                x2={W - padX}
                y1={safeBotY}
                y2={safeBotY}
                stroke="var(--accent)"
                strokeDasharray="4 4"
                strokeWidth="1.2"
              />
              <text x="4" y={safeTopY + 4} fill="var(--muted)" fontSize="11">
                {safeMax}°C
              </text>
              <text x="4" y={safeBotY + 4} fill="var(--muted)" fontSize="11">
                {safeMin}°C
              </text>
              {chartPoints.length > 1 && (
                <polyline
                  fill="none"
                  stroke="var(--accent)"
                  strokeWidth="2.4"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  points={polyPoints}
                />
              )}
              {chartPoints.map((p, idx) => {
                const cx = toX(idx);
                const cy = toY(Number(p.temperature_c));
                return (
                  <circle
                    key={p.$id || idx}
                    cx={cx}
                    cy={cy}
                    r="4"
                    fill={p.in_range ? "var(--accent)" : "var(--danger)"}
                    stroke="var(--surface)"
                    strokeWidth="1.5"
                  >
                    <title>
                      {`${Number(p.temperature_c).toFixed(2)} °C at ${formatIstTime(p.recorded_at)}`}
                    </title>
                  </circle>
                );
              })}
            </svg>
            <div className="cc-chart-legend">
              <span>Green band: Configured Safe Range ({safeMin}–{safeMax} °C)</span>
              <span>Green dot: In Range</span>
              <span style={{ color: "var(--danger)" }}>Red dot: Excursion</span>
            </div>
          </div>
        )}
      </section>

      <section className="card">
        <div className="panel-header">
          <div>
            <h2>Per-Beacon Compliance Breakdown</h2>
            <span className="muted">
              Aggregated min/avg/max °C and SLA % from active telemetry window
            </span>
          </div>
        </div>
        <div className="cc-table-wrap">
          <table className="cc-table">
            <thead>
              <tr>
                <th>Beacon</th>
                <th>Entity</th>
                <th>Allowed Band</th>
                <th>Logs</th>
                <th>Min / Avg / Max</th>
                <th>Excursions</th>
                <th>Compliance %</th>
                <th>Avg RSSI</th>
              </tr>
            </thead>
            <tbody>
              {beaconStats.map((st) => (
                <tr key={st.beacon.$id}>
                  <td>
                    <strong>{st.beacon.name}</strong>
                  </td>
                  <td>{st.entity?.name || st.beacon.entity_id}</td>
                  <td>
                    {st.beacon.min_temp_c}–{st.beacon.max_temp_c}°C
                  </td>
                  <td>{st.count}</td>
                  <td>
                    {st.min} / <strong>{st.avg}</strong> / {st.max} °C
                  </td>
                  <td>
                    <span
                      style={{
                        color: st.excursions > 0 ? "var(--danger)" : "inherit",
                        fontWeight: st.excursions > 0 ? 700 : 400
                      }}
                    >
                      {st.excursions}
                    </span>
                  </td>
                  <td>
                    {st.pct === null ? (
                      "--"
                    ) : (
                      <>
                        <span className="cc-progress-track">
                          <span
                            className={`cc-progress-fill ${st.pct < 95 ? "warn" : ""}`}
                            style={{ width: `${Math.min(100, Math.max(0, st.pct))}%` }}
                          />
                        </span>
                        <strong>{st.pct.toFixed(1)}%</strong>
                      </>
                    )}
                  </td>
                  <td>
                    {st.avgRssi !== null
                      ? `${st.avgRssi} dBm (${getRssiQuality(st.avgRssi)})`
                      : "--"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}

export default function HardwareGuideTab({ backendUrl }) {
  const cleanUrl = String(backendUrl || "").replace(/\/+$/, "");
  return (
    <section className="card">
      <div className="panel-header">
        <div>
          <h2>Bridge &amp; Beacon Integration</h2>
          <span className="muted">
            BLE Service UUID 00005242-0000-1000-8000-00805f9b34fb · Packet 0x01 (Temp) /
            0x03 (Humidity)
          </span>
        </div>
      </div>
      <div className="cc-code-box">
        {`1. Fetch Beacon whitelist from Bridge:
GET ${cleanUrl}/coldchain/bridge/config?device_uid=YOUR_BRIDGE_UID
Header: x-device-secret: YOUR_BRIDGE_SECRET

2. Push Beacon temperature readings (decoded or raw_hex):
POST ${cleanUrl}/coldchain/telemetry
Header: x-device-secret: YOUR_BRIDGE_SECRET
Body:
{
  "device_uid": "YOUR_BRIDGE_UID",
  "readings": [
    {
      "mac_address": "A4:C1:38:11:22:33",
      "temperature_c": 4.5,
      "humidity": 60,
      "rssi": -62
    }
  ]
}`}
      </div>
    </section>
  );
}

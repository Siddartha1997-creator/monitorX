const CFG_KEY = "monitorx_coldchain_cfg_v1";
const SANDBOX_KEY = "monitorx_coldchain_sandbox_v1";
const AUTH_KEY = "monitorx_coldchain_auth_v1";

export const COLDCHAIN_DEFAULTS = {
  backendUrl: "https://monitorx.sgp.appwrite.run",
  readSecret: "",
  deviceSecret: "",
  orgKey: "",
  activeOrgId: "",
  sandboxMode: false
};

export const USER_ROLES = {
  developer: { value: "developer", label: "Developer", scope: "All Organizations" },
  admin: { value: "admin", label: "Org Admin", scope: "Full Organization" },
  supervisor: { value: "supervisor", label: "Supervisor", scope: "Assigned Entity" },
  user: { value: "user", label: "User", scope: "Monitor & Logs" }
};

export function normalizeRole(raw) {
  const r = String(raw || "").trim().toLowerCase();
  if (r === "developer" || r === "superadmin" || r === "dev") return "developer";
  if (r === "admin" || r === "owner" || r === "org_admin") return "admin";
  if (r === "supervisor" || r === "entity_supervisor" || r === "manager") return "supervisor";
  return "user";
}

export function loadAuthSession() {
  try {
    const raw = localStorage.getItem(AUTH_KEY) || sessionStorage.getItem(AUTH_KEY);
    if (!raw) return { token: "", user: null, org: null, entity: null };
    const parsed = JSON.parse(raw);
    if (parsed?.user) {
      parsed.user = { ...parsed.user, role: normalizeRole(parsed.user.role) };
    }
    return parsed;
  } catch {
    return { token: "", user: null, org: null, entity: null };
  }
}

export function saveAuthSession(session, remember = true) {
  const json = JSON.stringify(session);
  if (remember) {
    sessionStorage.removeItem(AUTH_KEY);
    localStorage.setItem(AUTH_KEY, json);
  } else {
    localStorage.removeItem(AUTH_KEY);
    sessionStorage.setItem(AUTH_KEY, json);
  }
}

export function clearAuthSession() {
  localStorage.removeItem(AUTH_KEY);
  sessionStorage.removeItem(AUTH_KEY);
  return { token: "", user: null, org: null, entity: null };
}

export const ORG_PLANS = [
  { value: "starter", label: "Starter (1–5 Sites)" },
  { value: "growth", label: "Growth (6–25 Sites)" },
  { value: "enterprise", label: "Enterprise (State / Chain)" }
];

export const INDIAN_STATES = [
  "Andhra Pradesh",
  "Assam",
  "Bihar",
  "Chandigarh",
  "Chhattisgarh",
  "Delhi",
  "Goa",
  "Gujarat",
  "Haryana",
  "Himachal Pradesh",
  "Jammu & Kashmir",
  "Jharkhand",
  "Karnataka",
  "Kerala",
  "Madhya Pradesh",
  "Maharashtra",
  "Odisha",
  "Punjab",
  "Rajasthan",
  "Tamil Nadu",
  "Telangana",
  "Uttar Pradesh",
  "Uttarakhand",
  "West Bengal"
];

export const ENTITY_TYPES = [
  { value: "pharmacy", label: "Pharmacy / Chemist" },
  { value: "cold_storage", label: "Cold Storage Warehouse" },
  { value: "vaccine_depot", label: "Vaccine / Immunisation Depot" },
  { value: "blood_bank", label: "Blood Bank" },
  { value: "dairy_chill", label: "Dairy / Food Chiller" },
  { value: "diagnostic_lab", label: "Diagnostic / Pathology Lab" }
];

export const TEMP_PRESETS = [
  { id: "vaccine", label: "Vaccine / Insulin (2–8 °C)", zone: "2-8C Vaccine Fridge", min: 2, max: 8 },
  { id: "freezer", label: "Deep Freezer (-25 to -15 °C)", zone: "Deep Freezer", min: -25, max: -15 },
  { id: "chiller", label: "Cold Room (0–4 °C)", zone: "Cold Storage Chamber", min: 0, max: 4 },
  { id: "ambient", label: "Pharma Store (15–25 °C)", zone: "Controlled Ambient", min: 15, max: 25 }
];

export function loadColdChainConfig() {
  try {
    const raw = localStorage.getItem(CFG_KEY);
    return raw ? { ...COLDCHAIN_DEFAULTS, ...JSON.parse(raw) } : { ...COLDCHAIN_DEFAULTS };
  } catch {
    return { ...COLDCHAIN_DEFAULTS };
  }
}

export function saveColdChainConfig(cfg) {
  localStorage.setItem(CFG_KEY, JSON.stringify(cfg));
}

export function normalizeMac(raw) {
  const clean = String(raw || "").replace(/[^0-9a-fA-F]/g, "").toUpperCase();
  if (clean.length !== 12) return null;
  return clean.match(/.{2}/g).join(":");
}

export function getRssiQuality(rssi) {
  if (rssi === null || rssi === undefined || rssi === 0) return "--";
  if (rssi >= -65) return "Good";
  if (rssi >= -80) return "Average";
  return "Poor";
}

export function formatIstTime(iso) {
  if (!iso) return "Never";
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return "Never";
  return new Date(ms).toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit"
  });
}

function emptySandbox() {
  return { orgs: [], users: [], entities: [], masters: [], beacons: [], logs: [] };
}

function readSandbox() {
  try {
    const raw = localStorage.getItem(SANDBOX_KEY);
    return raw ? { ...emptySandbox(), ...JSON.parse(raw) } : emptySandbox();
  } catch {
    return emptySandbox();
  }
}

function writeSandbox(db) {
  localStorage.setItem(SANDBOX_KEY, JSON.stringify(db));
}

function makeId(prefix) {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}`;
}

async function apiRequest(cfg, path, { method = "GET", body = null, includeDeviceSecret = false } = {}) {
  const base = (cfg.backendUrl || "").trim().replace(/\/+$/, "");
  if (!base) {
    throw new Error("Set Appwrite Function URL in Settings");
  }
  const headers = { "Content-Type": "application/json" };
  const auth = loadAuthSession();
  if (auth?.token) {
    headers.Authorization = `Bearer ${auth.token}`;
  }
  if (cfg.orgKey?.trim()) {
    headers["x-org-key"] = cfg.orgKey.trim();
  }
  if (cfg.readSecret?.trim()) {
    headers["x-read-secret"] = cfg.readSecret.trim();
  }
  if (includeDeviceSecret && cfg.deviceSecret?.trim()) {
    headers["x-device-secret"] = cfg.deviceSecret.trim();
  }

  const res = await fetch(`${base}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store"
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || data.message || `HTTP ${res.status}`);
  }
  return data;
}

export async function fetchAuthStatus(cfg) {
  if (cfg.sandboxMode) {
    const db = readSandbox();
    const users = db.users || [];
    return {
      ok: true,
      has_users: users.length > 0,
      has_developer: users.some((u) => normalizeRole(u.role) === "developer")
    };
  }
  return apiRequest(cfg, "/coldchain/auth/status");
}

export async function registerAccount(cfg, payload) {
  if (cfg.sandboxMode) {
    const db = readSandbox();
    const email = String(payload.email || "").trim().toLowerCase();
    if ((db.users || []).some((u) => u.email === email)) {
      throw new Error("An account with this email already exists");
    }
    const hasDev = (db.users || []).some((u) => normalizeRole(u.role) === "developer");
    let org = null;
    let entity = null;
    let orgId = payload.org_id || "";
    let entityId = payload.entity_id || "";
    let role = normalizeRole(payload.role || "user");

    if (!hasDev && (payload.claim_developer || (!payload.org_name?.trim() && !orgId))) {
      role = "developer";
      orgId = "";
      entityId = "";
    } else if (payload.org_name?.trim()) {
      const slug = payload.org_name
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "");
      org = {
        $id: makeId("org"),
        name: payload.org_name.trim(),
        slug: slug || makeId("org"),
        plan_tier: payload.plan_tier || "starter",
        billing_state: payload.billing_state || "Karnataka",
        gstin: (payload.gstin || "").trim().toUpperCase(),
        api_key: `org_${Math.random().toString(36).slice(2, 14)}`,
        contact_email: email,
        contact_phone: payload.phone || "",
        status: "active",
        created_at: new Date().toISOString()
      };
      db.orgs = [org, ...(db.orgs || [])];
      orgId = org.$id;
      entityId = "";
      role = "admin";
    } else if (payload.org_key?.trim()) {
      org = (db.orgs || []).find((o) => o.api_key === payload.org_key.trim()) || null;
      if (!org) throw new Error("Invalid Organization Key (x-org-key)");
      orgId = org.$id;
      role = "user";
    } else if (orgId) {
      org = (db.orgs || []).find((o) => o.$id === orgId) || null;
      if (!org) throw new Error("Selected organization not found");
      role = "user";
    } else {
      throw new Error("Provide an Organization Name or Organization Key.");
    }

    const user = {
      $id: makeId("usr"),
      email,
      name: payload.name.trim(),
      phone: payload.phone || "",
      password: payload.password,
      role,
      org_id: orgId,
      entity_id: entityId,
      status: "active",
      created_at: new Date().toISOString()
    };
    db.users = [user, ...(db.users || [])];
    writeSandbox(db);
    const { password: _, ...safeUser } = user;
    const session = { token: `sbx_${user.$id}`, user: safeUser, org, entity };
    saveAuthSession(session, payload.remember !== false);
    return { ok: true, ...session };
  }
  const data = await apiRequest(cfg, "/coldchain/auth/register", { method: "POST", body: payload });
  saveAuthSession(
    {
      token: data.token,
      user: { ...data.user, role: normalizeRole(data.user?.role) },
      org: data.org || null,
      entity: data.entity || null
    },
    payload.remember !== false
  );
  return data;
}

export async function loginAccount(cfg, payload) {
  if (cfg.sandboxMode) {
    const db = readSandbox();
    const email = String(payload.email || "").trim().toLowerCase();
    const user = (db.users || []).find(
      (u) => u.email === email && u.password === payload.password
    );
    if (!user) {
      throw new Error("Invalid email or password");
    }
    const org = user.org_id ? (db.orgs || []).find((o) => o.$id === user.org_id) || null : null;
    const entity = user.entity_id
      ? (db.entities || []).find((e) => e.$id === user.entity_id) || null
      : null;
    const { password: _, ...safeUser } = user;
    safeUser.role = normalizeRole(safeUser.role);
    const session = { token: `sbx_${user.$id}`, user: safeUser, org, entity };
    saveAuthSession(session, payload.remember !== false);
    return { ok: true, ...session };
  }
  const data = await apiRequest(cfg, "/coldchain/auth/login", { method: "POST", body: payload });
  saveAuthSession(
    {
      token: data.token,
      user: { ...data.user, role: normalizeRole(data.user?.role) },
      org: data.org || null,
      entity: data.entity || null
    },
    payload.remember !== false
  );
  return data;
}

export async function fetchCurrentAccount(cfg) {
  const auth = loadAuthSession();
  if (!auth?.token) return null;
  if (cfg.sandboxMode) {
    return auth;
  }
  const data = await apiRequest(cfg, "/coldchain/auth/me");
  const remembered = Boolean(localStorage.getItem(AUTH_KEY));
  const session = {
    token: auth.token,
    user: { ...data.user, role: normalizeRole(data.user?.role) },
    org: data.org || null,
    entity: data.entity || null
  };
  saveAuthSession(session, remembered);
  return session;
}

export async function updateAuthProfile(cfg, payload) {
  if (cfg.sandboxMode) {
    const db = readSandbox();
    const auth = loadAuthSession();
    db.users = (db.users || []).map((u) =>
      u.$id === auth?.user?.$id ? { ...u, name: payload.name, phone: payload.phone || "" } : u
    );
    writeSandbox(db);
    const updatedUser = { ...auth.user, name: payload.name, phone: payload.phone || "" };
    saveAuthSession({ ...auth, user: updatedUser }, Boolean(localStorage.getItem(AUTH_KEY)));
    return { ok: true, user: updatedUser };
  }
  const data = await apiRequest(cfg, "/coldchain/auth/profile", { method: "POST", body: payload });
  const auth = loadAuthSession();
  const updatedUser = { ...data.user, role: normalizeRole(data.user?.role) };
  saveAuthSession({ ...auth, user: updatedUser }, Boolean(localStorage.getItem(AUTH_KEY)));
  return data;
}

export async function changeAuthPassword(cfg, payload) {
  if (cfg.sandboxMode) {
    const db = readSandbox();
    const auth = loadAuthSession();
    const found = (db.users || []).find((u) => u.$id === auth?.user?.$id);
    if (!found || found.password !== payload.current_password) {
      throw new Error("Current password is incorrect");
    }
    db.users = (db.users || []).map((u) =>
      u.$id === found.$id ? { ...u, password: payload.new_password } : u
    );
    writeSandbox(db);
    return { ok: true };
  }
  return apiRequest(cfg, "/coldchain/auth/password", { method: "POST", body: payload });
}

export async function resetTeamPassword(cfg, { user_id, new_password }) {
  if (cfg.sandboxMode) {
    const db = readSandbox();
    db.users = (db.users || []).map((u) =>
      u.$id === user_id ? { ...u, password: new_password } : u
    );
    writeSandbox(db);
    return { ok: true };
  }
  return apiRequest(cfg, "/coldchain/users/reset-password", {
    method: "POST",
    body: { user_id, new_password }
  });
}

export async function assignBridgeUser(cfg, bridgeId, userId) {
  if (cfg.sandboxMode) {
    const db = readSandbox();
    db.masters = (db.masters || []).map((m) =>
      m.$id === bridgeId ? { ...m, user_id: userId || "" } : m
    );
    writeSandbox(db);
    const updated = db.masters.find((m) => m.$id === bridgeId);
    return { ok: true, bridge: updated, master: updated };
  }
  return apiRequest(cfg, "/coldchain/bridges/assign", {
    method: "POST",
    body: { bridge_id: bridgeId, user_id: userId || "" }
  });
}

export async function assignBeaconUser(cfg, beaconId, userId) {
  if (cfg.sandboxMode) {
    const db = readSandbox();
    db.beacons = (db.beacons || []).map((b) =>
      b.$id === beaconId ? { ...b, user_id: userId || "" } : b
    );
    writeSandbox(db);
    const updated = db.beacons.find((b) => b.$id === beaconId);
    return { ok: true, beacon: updated };
  }
  return apiRequest(cfg, "/coldchain/beacons/assign", {
    method: "POST",
    body: { beacon_id: beaconId, user_id: userId || "" }
  });
}

export async function createTeamUser(cfg, payload) {
  if (cfg.sandboxMode) {
    const db = readSandbox();
    const email = String(payload.email || "").trim().toLowerCase();
    if ((db.users || []).some((u) => u.email === email)) {
      throw new Error("Email already registered");
    }
    const user = {
      $id: makeId("usr"),
      email,
      name: payload.name.trim(),
      phone: payload.phone || "",
      password: payload.password,
      role: normalizeRole(payload.role),
      org_id: payload.role === "developer" ? "" : payload.org_id || "",
      entity_id: payload.role === "supervisor" || payload.role === "user" ? payload.entity_id || "" : "",
      status: "active",
      created_at: new Date().toISOString()
    };
    db.users = [user, ...(db.users || [])];
    writeSandbox(db);
    const { password: _, ...safeUser } = user;
    return { ok: true, user: safeUser };
  }
  return apiRequest(cfg, "/coldchain/users", { method: "POST", body: payload });
}

export async function deleteTeamUser(cfg, id) {
  if (cfg.sandboxMode) {
    const db = readSandbox();
    db.users = (db.users || []).filter((u) => u.$id !== id);
    writeSandbox(db);
    return { ok: true };
  }
  return apiRequest(cfg, "/coldchain/users/delete", { method: "POST", body: { id } });
}

export async function fetchColdChainOverview(cfg) {
  if (cfg.sandboxMode) {
    const db = readSandbox();
    const auth = loadAuthSession();
    const role = normalizeRole(auth?.user?.role || "developer");
    const lockedOrgId = role === "developer" ? "" : auth?.user?.org_id || "";
    const lockedEntityId =
      role === "supervisor" || (role === "user" && auth?.user?.entity_id)
        ? auth?.user?.entity_id || ""
        : "";
    const orgId = lockedOrgId || (cfg.activeOrgId || "").trim();
    const filterItems = (items, isEntity = false) =>
      items.filter((x) => {
        if (orgId && x.org_id !== orgId) return false;
        if (lockedEntityId) {
          return isEntity ? x.$id === lockedEntityId : x.entity_id === lockedEntityId;
        }
        return true;
      });
    let scopedMasters = filterItems(db.masters || []);
    let scopedBeacons = filterItems(db.beacons || []);
    let scopedLogs = filterItems(db.logs || []);
    if (role === "user" && auth?.user?.$id) {
      const uid = auth.user.$id;
      scopedMasters = scopedMasters.filter((m) => m.user_id === uid);
      const mIds = new Set(scopedMasters.map((m) => m.$id));
      scopedBeacons = scopedBeacons.filter((b) => b.user_id === uid || mIds.has(b.master_id));
      const bIds = new Set(scopedBeacons.map((b) => b.$id));
      scopedLogs = scopedLogs.filter((l) => bIds.has(l.beacon_id) || l.user_id === uid);
    }
    const safeUsers = (db.users || [])
      .filter((u) => {
        if (role === "user") return u.$id === auth?.user?.$id;
        if (orgId && u.org_id !== orgId) return false;
        if (lockedEntityId && u.entity_id !== lockedEntityId) return false;
        return true;
      })
      .map(({ password: _, ...u }) => ({ ...u, role: normalizeRole(u.role) }));

    return {
      ok: true,
      role,
      scoped_org_id: lockedOrgId,
      scoped_entity_id: lockedEntityId,
      orgs: lockedOrgId ? db.orgs.filter((o) => o.$id === lockedOrgId) : db.orgs,
      entities: filterItems(db.entities || [], true),
      masters: scopedMasters,
      beacons: scopedBeacons,
      logs: scopedLogs,
      users: safeUsers,
      sandbox: true
    };
  }
  const params = new URLSearchParams();
  if (cfg.activeOrgId) params.set("org_id", cfg.activeOrgId);
  if (cfg.activeUserId) params.set("user_id", cfg.activeUserId);
  const qs = params.toString() ? `?${params.toString()}` : "";
  return apiRequest(cfg, `/coldchain/overview${qs}`);
}

export async function syncColdChainTables(cfg) {
  if (cfg.sandboxMode) {
    return { ok: true, sandbox: true };
  }
  return apiRequest(cfg, "/coldchain/schema/sync", { method: "POST", body: {} });
}

export async function registerOrganization(cfg, payload) {
  if (cfg.sandboxMode) {
    const db = readSandbox();
    const slug =
      String(payload.name || "")
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "") || makeId("org");
    const org = {
      $id: makeId("org"),
      ...payload,
      slug,
      api_key: `org_${Math.random().toString(36).slice(2, 14)}${Math.random().toString(36).slice(2, 8)}`,
      status: "active",
      created_at: new Date().toISOString()
    };
    db.orgs = [org, ...db.orgs];
    writeSandbox(db);
    return { ok: true, org };
  }
  return apiRequest(cfg, "/coldchain/orgs", { method: "POST", body: payload });
}

export async function registerEntity(cfg, payload) {
  if (cfg.sandboxMode) {
    const db = readSandbox();
    const entity = {
      $id: makeId("ent"),
      org_id: payload.org_id || cfg.activeOrgId || "",
      ...payload,
      status: "active",
      created_at: new Date().toISOString()
    };
    db.entities = [entity, ...db.entities];
    writeSandbox(db);
    return { ok: true, entity };
  }
  return apiRequest(cfg, "/coldchain/entities", { method: "POST", body: payload });
}

export async function registerMaster(cfg, payload) {
  if (cfg.sandboxMode) {
    const db = readSandbox();
    const entity = db.entities.find((e) => e.$id === payload.entity_id);
    const uid =
      (payload.device_uid || "").trim().toUpperCase() ||
      `BRG-${Math.random().toString(16).slice(2, 10).toUpperCase()}`;
    const secret =
      (payload.device_secret || "").trim() ||
      `mx_${Math.random().toString(36).slice(2, 14)}${Math.random().toString(36).slice(2, 8)}`;
    const master = {
      $id: makeId("brg"),
      org_id: entity?.org_id || cfg.activeOrgId || "",
      user_id: payload.user_id || "",
      ...payload,
      device_uid: uid,
      device_secret: secret,
      hardware_type: payload.hardware_type || "bridge",
      firmware_version: "1.0.0",
      scan_interval_sec: Number(payload.scan_interval_sec) || 60,
      status: "pending",
      created_at: new Date().toISOString()
    };
    db.masters = [master, ...db.masters];
    writeSandbox(db);
    return { ok: true, master, bridge: master };
  }
  return apiRequest(cfg, "/coldchain/bridges", { method: "POST", body: payload });
}

export async function registerBeacon(cfg, payload) {
  const mac = normalizeMac(payload.mac_address);
  if (!mac) {
    throw new Error("Enter a valid 12-hex BLE MAC (e.g. A4:C1:38:12:34:56)");
  }
  if (cfg.sandboxMode) {
    const db = readSandbox();
    const master = db.masters.find((m) => m.$id === payload.master_id);
    const beacon = {
      $id: makeId("bcn"),
      org_id: master?.org_id || cfg.activeOrgId || "",
      entity_id: master?.entity_id || payload.entity_id || "",
      master_id: payload.master_id,
      user_id: payload.user_id || master?.user_id || "",
      name: payload.name,
      mac_address: mac,
      model: payload.model || "Beacon",
      zone_name: payload.zone_name || "Custom Storage Zone",
      min_temp_c: Number(payload.min_temp_c),
      max_temp_c: Number(payload.max_temp_c),
      alert_state: "offline",
      created_at: new Date().toISOString()
    };
    db.beacons = [beacon, ...db.beacons];
    writeSandbox(db);
    return { ok: true, beacon };
  }
  return apiRequest(cfg, "/coldchain/beacons", {
    method: "POST",
    body: { ...payload, mac_address: mac }
  });
}

export async function deleteColdChainRecord(cfg, kind, id) {
  if (cfg.sandboxMode) {
    const db = readSandbox();
    if (kind === "orgs") db.orgs = db.orgs.filter((x) => x.$id !== id);
    if (kind === "entities") db.entities = db.entities.filter((x) => x.$id !== id);
    if (kind === "masters") db.masters = db.masters.filter((x) => x.$id !== id);
    if (kind === "beacons") db.beacons = db.beacons.filter((x) => x.$id !== id);
    writeSandbox(db);
    return { ok: true };
  }
  return apiRequest(cfg, `/coldchain/${kind}/delete`, { method: "POST", body: { id } });
}

export async function sendTestTelemetry(cfg, { master, beacon, temperatureC, humidity, rssi }) {
  const nowIso = new Date().toISOString();
  if (cfg.sandboxMode) {
    const db = readSandbox();
    const inRange =
      temperatureC >= Number(beacon.min_temp_c ?? -999) &&
      temperatureC <= Number(beacon.max_temp_c ?? 999);
    const alertState = inRange
      ? "ok"
      : temperatureC > Number(beacon.max_temp_c ?? 999)
        ? "high"
        : "low";

    db.beacons = db.beacons.map((b) =>
      b.$id === beacon.$id
        ? {
            ...b,
            last_temp_c: temperatureC,
            last_humidity: humidity,
            last_rssi: rssi,
            last_seen_at: nowIso,
            alert_state: alertState
          }
        : b
    );
    db.masters = db.masters.map((m) =>
      m.$id === master.$id ? { ...m, last_seen_at: nowIso, status: "online" } : m
    );
    db.logs = [
      {
        $id: makeId("log"),
        org_id: master.org_id || beacon.org_id || "",
        entity_id: beacon.entity_id,
        master_id: master.$id,
        beacon_id: beacon.$id,
        mac_address: beacon.mac_address,
        temperature_c: temperatureC,
        humidity,
        rssi,
        packet_type: "0x01",
        in_range: inRange,
        recorded_at: nowIso
      },
      ...db.logs
    ].slice(0, 100);
    writeSandbox(db);
    return { ok: true };
  }

  const secret = cfg.deviceSecret?.trim() || master.device_secret || "";
  const base = (cfg.backendUrl || "").trim().replace(/\/+$/, "");
  const res = await fetch(`${base}/coldchain/telemetry`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-device-secret": secret
    },
    body: JSON.stringify({
      device_uid: master.device_uid,
      master_id: master.$id,
      readings: [
        {
          beacon_id: beacon.$id,
          mac_address: beacon.mac_address,
          temperature_c: temperatureC,
          humidity,
          rssi,
          packet_type: "0x01",
          recorded_at: nowIso
        }
      ]
    })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || data.message || `HTTP ${res.status}`);
  }
  return data;
}

export function buildDemoOverview() {
  const now = Date.now();
  const isoAt = (offsetMs) => new Date(now + offsetMs).toISOString();

  const orgs = [
    {
      $id: "org_demo_apollo",
      name: "Apollo Vaccine Distribution",
      plan_tier: "growth",
      billing_state: "Karnataka",
      gstin: "29AAACA1234B1Z5",
      contact_email: "ops@apollodemo.in",
      contact_phone: "+91 8041234567",
      api_key: "org_demo_apollo_key"
    },
    {
      $id: "org_demo_medplus",
      name: "MedPlus Cold Labs",
      plan_tier: "starter",
      billing_state: "Maharashtra",
      gstin: "27AABCM5678C1Z2",
      contact_email: "ops@medplusdemo.in",
      contact_phone: "+91 2249876543",
      api_key: "org_demo_medplus_key"
    }
  ];

  const entities = [
    {
      $id: "ent_demo_1",
      org_id: "org_demo_apollo",
      name: "Indiranagar Pharmacy Hub",
      entity_type: "pharmacy",
      city: "Bengaluru",
      state: "Karnataka",
      pincode: "560038"
    },
    {
      $id: "ent_demo_2",
      org_id: "org_demo_apollo",
      name: "Peenya Vaccine Depot",
      entity_type: "vaccine_depot",
      city: "Bengaluru",
      state: "Karnataka",
      pincode: "560058"
    },
    {
      $id: "ent_demo_3",
      org_id: "org_demo_medplus",
      name: "Andheri Biologics Storage",
      entity_type: "cold_storage",
      city: "Mumbai",
      state: "Maharashtra",
      pincode: "400053"
    },
    {
      $id: "ent_demo_4",
      org_id: "org_demo_medplus",
      name: "Jayanagar Diagnostic Lab",
      entity_type: "diagnostic_lab",
      city: "Bengaluru",
      state: "Karnataka",
      pincode: "560041"
    }
  ];

  const masters = [
    {
      $id: "brg_demo_1",
      org_id: "org_demo_apollo",
      entity_id: "ent_demo_1",
      name: "Indiranagar Chiller Bridge",
      device_uid: "BRG-BLR-01",
      hardware_type: "bridge",
      device_secret: "mx_demo_blr_01",
      scan_interval_sec: 30,
      status: "online",
      last_seen_at: isoAt(-4000)
    },
    {
      $id: "brg_demo_1b",
      org_id: "org_demo_apollo",
      entity_id: "ent_demo_1",
      name: "Indiranagar Dispatch Bridge",
      device_uid: "BRG-BLR-01B",
      hardware_type: "bridge-pro",
      device_secret: "mx_demo_blr_01b",
      scan_interval_sec: 30,
      status: "online",
      last_seen_at: isoAt(-6000)
    },
    {
      $id: "brg_demo_2",
      org_id: "org_demo_apollo",
      entity_id: "ent_demo_2",
      name: "Peenya Vault Bridge",
      device_uid: "BRG-BLR-02",
      hardware_type: "bridge",
      device_secret: "mx_demo_blr_02",
      scan_interval_sec: 30,
      status: "online",
      last_seen_at: isoAt(-7000)
    },
    {
      $id: "brg_demo_3",
      org_id: "org_demo_medplus",
      entity_id: "ent_demo_3",
      name: "Andheri Deep-Freeze Bridge",
      device_uid: "BRG-BOM-01",
      hardware_type: "bridge",
      device_secret: "mx_demo_bom_01",
      scan_interval_sec: 60,
      status: "online",
      last_seen_at: isoAt(-11000)
    },
    {
      $id: "brg_demo_4",
      org_id: "org_demo_medplus",
      entity_id: "ent_demo_4",
      name: "Jayanagar Lab Bridge",
      device_uid: "BRG-BLR-03",
      hardware_type: "bridge",
      device_secret: "mx_demo_blr_03",
      scan_interval_sec: 30,
      status: "online",
      last_seen_at: isoAt(-3000)
    }
  ];

  const beacons = [
    {
      $id: "bcn_demo_1",
      org_id: "org_demo_apollo",
      entity_id: "ent_demo_1",
      master_id: "brg_demo_1",
      name: "Insulin Walk-In #1",
      mac_address: "A4:C1:38:10:01:01",
      model: "Beacon",
      zone_name: "2-8C Vaccine Fridge",
      min_temp_c: 2,
      max_temp_c: 8,
      last_temp_c: 4.35,
      last_humidity: 54,
      last_rssi: -58,
      last_seen_at: isoAt(-4000),
      alert_state: "ok"
    },
    {
      $id: "bcn_demo_2",
      org_id: "org_demo_apollo",
      entity_id: "ent_demo_1",
      master_id: "brg_demo_1",
      name: "Biologics Chiller #2",
      mac_address: "A4:C1:38:10:01:02",
      model: "Beacon",
      zone_name: "2-8C Vaccine Fridge",
      min_temp_c: 2,
      max_temp_c: 8,
      last_temp_c: 5.15,
      last_humidity: 57,
      last_rssi: -64,
      last_seen_at: isoAt(-9000),
      alert_state: "ok"
    },
    {
      $id: "bcn_demo_3",
      org_id: "org_demo_apollo",
      entity_id: "ent_demo_2",
      master_id: "brg_demo_2",
      name: "Polio Freezer Vault",
      mac_address: "A4:C1:38:20:02:01",
      model: "Beacon",
      zone_name: "-20C Deep Freezer",
      min_temp_c: -25,
      max_temp_c: -15,
      last_temp_c: -18.4,
      last_humidity: 41,
      last_rssi: -61,
      last_seen_at: isoAt(-7000),
      alert_state: "ok"
    },
    {
      $id: "bcn_demo_4",
      org_id: "org_demo_apollo",
      entity_id: "ent_demo_1",
      master_id: "brg_demo_1",
      name: "OPD Ambient Counter",
      mac_address: "A4:C1:38:10:01:03",
      model: "Beacon",
      zone_name: "15-25C CRT Pharmacy",
      min_temp_c: 15,
      max_temp_c: 25,
      last_temp_c: 21.6,
      last_humidity: 52,
      last_rssi: -69,
      last_seen_at: isoAt(-14000),
      alert_state: "ok"
    },
    {
      $id: "bcn_demo_5",
      org_id: "org_demo_medplus",
      entity_id: "ent_demo_3",
      master_id: "brg_demo_3",
      name: "Plasma Bay B",
      mac_address: "A4:C1:38:30:03:01",
      model: "Beacon",
      zone_name: "-20C Deep Freezer",
      min_temp_c: -25,
      max_temp_c: -15,
      last_temp_c: -17.9,
      last_humidity: 44,
      last_rssi: -66,
      last_seen_at: isoAt(-11000),
      alert_state: "ok"
    },
    {
      $id: "bcn_demo_6",
      org_id: "org_demo_medplus",
      entity_id: "ent_demo_4",
      master_id: "brg_demo_4",
      name: "Reagent Chiller A",
      mac_address: "A4:C1:38:40:04:01",
      model: "Beacon",
      zone_name: "Cold Storage Chamber",
      min_temp_c: 0,
      max_temp_c: 4,
      last_temp_c: 5.45,
      last_humidity: 61,
      last_rssi: -60,
      last_seen_at: isoAt(-3000),
      alert_state: "high"
    },
    {
      $id: "bcn_demo_7",
      org_id: "org_demo_apollo",
      entity_id: "ent_demo_1",
      master_id: "brg_demo_1b",
      name: "Cold Box Dispatch #4",
      mac_address: "A4:C1:38:10:02:01",
      model: "Beacon",
      zone_name: "Insulated Van Box",
      min_temp_c: 2,
      max_temp_c: 8,
      last_temp_c: 3.9,
      last_humidity: 50,
      last_rssi: -55,
      last_seen_at: isoAt(-6000),
      alert_state: "ok"
    }
  ];

  const logs = [
    ...beacons.map((b, idx) => ({
      $id: `log_demo_init_${idx}`,
      org_id: b.org_id,
      entity_id: b.entity_id,
      master_id: b.master_id,
      beacon_id: b.$id,
      mac_address: b.mac_address,
      temperature_c: b.last_temp_c,
      humidity: b.last_humidity,
      rssi: b.last_rssi,
      packet_type: "0x01",
      in_range: b.alert_state === "ok",
      recorded_at: b.last_seen_at
    })),
    ...beacons.map((b, idx) => ({
      $id: `log_demo_prev_${idx}`,
      org_id: b.org_id,
      entity_id: b.entity_id,
      master_id: b.master_id,
      beacon_id: b.$id,
      mac_address: b.mac_address,
      temperature_c: Number((b.last_temp_c - 0.18).toFixed(2)),
      humidity: b.last_humidity + 1,
      rssi: b.last_rssi - 2,
      packet_type: "0x01",
      in_range: b.alert_state === "ok",
      recorded_at: isoAt(-45000 - idx * 8000)
    })),
    ...beacons.map((b, idx) => ({
      $id: `log_demo_hist_${idx}`,
      org_id: b.org_id,
      entity_id: b.entity_id,
      master_id: b.master_id,
      beacon_id: b.$id,
      mac_address: b.mac_address,
      temperature_c: Number(((b.min_temp_c + b.max_temp_c) / 2).toFixed(2)),
      humidity: b.last_humidity,
      rssi: b.last_rssi - 1,
      packet_type: "0x01",
      in_range: true,
      recorded_at: isoAt(-120000 - idx * 10000)
    }))
  ];

  const users = [
    {
      $id: "usr_demo_dev",
      name: "Siddartha Suthraye",
      email: "siddartha@monitorx.in",
      phone: "+91 9800000001",
      role: "developer",
      org_id: "",
      entity_id: "",
      status: "active"
    },
    {
      $id: "usr_demo_admin",
      name: "Ananya Rao",
      email: "admin@apollodemo.in",
      phone: "+91 9800000002",
      role: "admin",
      org_id: "org_demo_apollo",
      entity_id: "",
      status: "active"
    },
    {
      $id: "usr_demo_sup",
      name: "Ramesh Kumar",
      email: "supervisor@apollodemo.in",
      phone: "+91 9800000003",
      role: "supervisor",
      org_id: "org_demo_apollo",
      entity_id: "ent_demo_1",
      status: "active"
    },
    {
      $id: "usr_demo_usr",
      name: "Kavya Nair",
      email: "viewer@apollodemo.in",
      phone: "+91 9800000004",
      role: "user",
      org_id: "org_demo_apollo",
      entity_id: "ent_demo_1",
      status: "active"
    }
  ];

  return { orgs, entities, masters, beacons, logs, users, scoped_org_id: "", scoped_entity_id: "" };
}

export function computeDemoSample(beacon, tick = 1) {
  const minT = Number(beacon?.min_temp_c ?? 2);
  const maxT = Number(beacon?.max_temp_c ?? 8);
  const mid = (minT + maxT) / 2;
  const prevTemp = Number.isFinite(Number(beacon?.last_temp_c))
    ? Number(beacon.last_temp_c)
    : mid;

  let nextTemp;
  if (tick % 8 === 0) {
    nextTemp = Number((maxT + 1.8 + Math.random() * 1.4).toFixed(2));
  } else {
    const pullToMid = (mid - prevTemp) * 0.35;
    const jitter = (Math.random() - 0.5) * 0.65;
    const clamped = Math.max(minT + 0.3, Math.min(maxT - 0.3, prevTemp + pullToMid + jitter));
    nextTemp = Number(clamped.toFixed(2));
  }

  const baseHum = Number.isFinite(Number(beacon?.last_humidity)) ? Number(beacon.last_humidity) : 54;
  const nextHum = Math.max(32, Math.min(82, Math.round(baseHum + (Math.random() - 0.5) * 4)));
  const baseRssi = Number.isFinite(Number(beacon?.last_rssi)) ? Number(beacon.last_rssi) : -62;
  const nextRssi = Math.max(-88, Math.min(-45, Math.round(baseRssi + (Math.random() - 0.5) * 5)));

  return { temperatureC: nextTemp, humidity: nextHum, rssi: nextRssi };
}

export async function syncDemoToAppwrite(cfg, { role = "developer", overview = {} } = {}) {
  if (!cfg.sandboxMode) {
    try {
      return await apiRequest(cfg, "/coldchain/demo/sync", { method: "POST", body: {} });
    } catch (err) {
      if (!String(err?.message || "").includes("Not found")) {
        throw err;
      }
    }
  }

  // Fallback path (also handles Sandbox or an older deployed backend without /demo/sync):
  const seed = buildDemoOverview();
  const created = { orgs: 0, entities: 0, bridges: 0, beacons: 0, logs: 0 };

  const existingOrgs = [...(overview.orgs || [])];
  const existingEntities = [...(overview.entities || [])];
  const existingBridges = [...(overview.masters || [])];
  const existingBeacons = [...(overview.beacons || [])];

  const orgMap = {};
  if (role === "developer") {
    for (const orgSpec of seed.orgs) {
      const found = existingOrgs.find(
        (o) =>
          o.slug === "apollo-vaccine-demo" ||
          o.name?.toLowerCase() === orgSpec.name.toLowerCase()
      );
      if (found) {
        orgMap[orgSpec.$id] = found;
      } else {
        const res = await registerOrganization(cfg, orgSpec);
        orgMap[orgSpec.$id] = res.org;
        existingOrgs.push(res.org);
        created.orgs += 1;
      }
    }
  } else if (existingOrgs[0]) {
    orgMap.org_demo_apollo = existingOrgs[0];
    orgMap.org_demo_medplus = existingOrgs[0];
  }

  const targetEntities =
    role === "supervisor"
      ? existingEntities.slice(0, 1)
      : role === "admin"
        ? seed.entities.slice(0, 2)
        : seed.entities;

  const entityMap = {};
  for (const entSpec of targetEntities) {
    const parentOrg = orgMap[entSpec.org_id] || existingOrgs[0];
    if (!parentOrg) continue;
    const found =
      role === "supervisor"
        ? entSpec
        : existingEntities.find(
            (e) => e.org_id === parentOrg.$id && e.name?.toLowerCase() === entSpec.name.toLowerCase()
          );
    if (found) {
      entityMap[entSpec.$id] = found;
    } else {
      const res = await registerEntity(cfg, { ...entSpec, org_id: parentOrg.$id });
      entityMap[entSpec.$id] = res.entity;
      existingEntities.push(res.entity);
      created.entities += 1;
    }
  }

  const bridgeMap = {};
  for (const brgSpec of seed.masters) {
    const parentEnt = entityMap[brgSpec.entity_id];
    if (!parentEnt) continue;
    const found = existingBridges.find(
      (b) => (b.device_uid || "").toUpperCase() === brgSpec.device_uid.toUpperCase()
    );
    if (found) {
      bridgeMap[brgSpec.$id] = found;
    } else {
      const res = await registerMaster(cfg, {
        entity_id: parentEnt.$id,
        name: brgSpec.name,
        device_uid: brgSpec.device_uid,
        hardware_type: brgSpec.hardware_type,
        scan_interval_sec: brgSpec.scan_interval_sec
      });
      const createdBrg = res.bridge || res.master;
      bridgeMap[brgSpec.$id] = createdBrg;
      existingBridges.push(createdBrg);
      created.bridges += 1;
    }
  }

  for (const bcnSpec of seed.beacons) {
    const parentBridge = bridgeMap[bcnSpec.master_id];
    if (!parentBridge) continue;
    let beaconDoc = existingBeacons.find(
      (b) => (b.mac_address || "").toUpperCase() === bcnSpec.mac_address.toUpperCase()
    );
    if (!beaconDoc) {
      const res = await registerBeacon(cfg, {
        master_id: parentBridge.$id,
        name: bcnSpec.name,
        mac_address: bcnSpec.mac_address,
        model: bcnSpec.model,
        zone_name: bcnSpec.zone_name,
        min_temp_c: bcnSpec.min_temp_c,
        max_temp_c: bcnSpec.max_temp_c
      });
      beaconDoc = res.beacon;
      existingBeacons.push(beaconDoc);
      created.beacons += 1;
    }
    await sendTestTelemetry(cfg, {
      master: parentBridge,
      beacon: beaconDoc,
      temperatureC: bcnSpec.last_temp_c,
      humidity: bcnSpec.last_humidity,
      rssi: bcnSpec.last_rssi
    });
    created.logs += 1;
  }

  return { ok: true, created };
}

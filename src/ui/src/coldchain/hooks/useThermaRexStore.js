import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  COLDCHAIN_DEFAULTS,
  USER_ROLES,
  assignBeaconUser,
  assignBridgeUser,
  changeAuthPassword,
  clearAuthSession,
  createTeamUser,
  deleteColdChainRecord,
  deleteTeamUser,
  fetchAuthStatus,
  fetchColdChainOverview,
  fetchCurrentAccount,
  formatIstTime,
  loadAuthSession,
  loadColdChainConfig,
  loginAccount,
  normalizeRole,
  registerAccount,
  registerBeacon,
  registerEntity,
  registerMaster,
  registerOrganization,
  resetTeamPassword,
  saveColdChainConfig,
  sendTestTelemetry,
  updateAuthProfile
} from "../../utils/coldChainApi";

export const NAV_ITEMS = [
  { id: "monitor", label: "Live Monitor", icon: "🌡️" },
  { id: "analytics", label: "Analytics", icon: "📊" },
  { id: "register", label: "Register Fleet", icon: "➕" },
  { id: "orgs", label: "Organizations", icon: "🏢" },
  { id: "team", label: "Team & Access", icon: "👥" },
  { id: "logs", label: "Audit Logs", icon: "📋" },
  { id: "hardware", label: "Bridge & Beacon Setup", icon: "📡" }
];

export default function useThermaRexStore() {
  const [config, setConfig] = useState(loadColdChainConfig);
  const [session, setSession] = useState(loadAuthSession);
  const [tab, setTab] = useState("monitor");
  const [sidebarCollapsed, setSidebarCollapsed] = useState(true);
  const sidebarRef = useRef(null);
  const [analyticsBeaconId, setAnalyticsBeaconId] = useState("");
  const [registerModalOpen, setRegisterModalOpen] = useState(false);
  const [registerStep, setRegisterStep] = useState(1);
  const [registerCreatingOrg, setRegisterCreatingOrg] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [overview, setOverview] = useState({
    orgs: [],
    entities: [],
    masters: [],
    beacons: [],
    logs: [],
    users: [],
    role: "user",
    scoped_org_id: "",
    scoped_entity_id: ""
  });
  const [selectedEntityId, setSelectedEntityId] = useState("");
  const [selectedUserId, setSelectedUserId] = useState("");
  const [dirEntityId, setDirEntityId] = useState("");
  const [dirBridgeId, setDirBridgeId] = useState("");
  const [loading, setLoading] = useState(false);
  const [busyAction, setBusyAction] = useState("");
  const [error, setError] = useState("");
  const [toast, setToast] = useState("");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [accountModalOpen, setAccountModalOpen] = useState(false);
  const [authStatus, setAuthStatus] = useState({
    checked: false,
    has_users: true,
    has_developer: true
  });
  const [authMode, setAuthMode] = useState("login");
  const [latestMasterCreds, setLatestMasterCreds] = useState(null);
  const [latestOrgCreds, setLatestOrgCreds] = useState(null);

  const [authForm, setAuthForm] = useState({
    name: "",
    email: "",
    phone: "+91 ",
    password: "",
    org_name: "",
    org_key: "",
    plan_tier: "starter",
    billing_state: "Karnataka",
    gstin: "",
    remember: true
  });

  const [profileForm, setProfileForm] = useState({
    name: "",
    phone: ""
  });

  const [pwForm, setPwForm] = useState({
    current_password: "",
    new_password: "",
    confirm_password: ""
  });

  const [resetPwUser, setResetPwUser] = useState(null);
  const [resetPwForm, setResetPwForm] = useState({ new_password: "" });

  const [teamForm, setTeamForm] = useState({
    name: "",
    email: "",
    phone: "+91 ",
    password: "",
    role: "user",
    org_id: "",
    entity_id: ""
  });

  const [orgForm, setOrgForm] = useState({
    name: "",
    plan_tier: "starter",
    billing_state: "Karnataka",
    gstin: "",
    contact_email: "",
    contact_phone: "+91 "
  });

  const [entityForm, setEntityForm] = useState({
    org_id: "",
    name: "",
    entity_type: "pharmacy",
    city: "",
    state: "Karnataka",
    pincode: "",
    address: "",
    contact_name: "",
    contact_phone: "+91 ",
    license_number: ""
  });

  const [masterForm, setMasterForm] = useState({
    entity_id: "",
    user_id: "",
    name: "",
    device_uid: "",
    hardware_type: "bridge",
    scan_interval_sec: 60
  });

  const [beaconForm, setBeaconForm] = useState({
    master_id: "",
    user_id: "",
    name: "",
    mac_address: "",
    zone_name: "Custom Storage Zone",
    min_temp_c: 2,
    max_temp_c: 8,
    presetId: "custom"
  });

  const [cfgDraft, setCfgDraft] = useState(config);

  const loadOverview = useCallback(async () => {
    if (!session?.token) return;
    setLoading(true);
    try {
      const data = await fetchColdChainOverview(config);
      setOverview({
        orgs: data.orgs || [],
        entities: data.entities || [],
        masters: data.masters || [],
        beacons: data.beacons || [],
        logs: data.logs || [],
        users: data.users || [],
        role: normalizeRole(data.role || session?.user?.role || "user"),
        scoped_org_id: data.scoped_org_id || "",
        scoped_entity_id: data.scoped_entity_id || ""
      });
      setError("");
    } catch (err) {
      setError(err.message || "Could not load telemetry data");
    } finally {
      setLoading(false);
    }
  }, [config, session?.token, session?.user?.role]);

  useEffect(() => {
    fetchAuthStatus(config)
      .then((st) => {
        setAuthStatus({
          checked: true,
          has_users: Boolean(st?.has_users),
          has_developer: Boolean(st?.has_developer)
        });
        if (st && st.has_developer === false) {
          setAuthMode("developer");
        }
      })
      .catch(() => {
        setAuthStatus({ checked: true, has_users: true, has_developer: true });
      });
  }, [config]);

  useEffect(() => {
    if (session?.token) {
      fetchCurrentAccount(config)
        .then((fresh) => {
          if (fresh) setSession(fresh);
        })
        .catch(() => {});
    }
  }, [config]);

  useEffect(() => {
    if (!session?.token) return undefined;
    loadOverview();
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") {
        loadOverview();
      }
    }, 15000);
    return () => clearInterval(timer);
  }, [loadOverview, session?.token]);

  useEffect(() => {
    if (!masterForm.entity_id && overview.entities.length > 0) {
      setMasterForm((prev) => ({ ...prev, entity_id: overview.entities[0].$id }));
    }
  }, [overview.entities, masterForm.entity_id]);

  useEffect(() => {
    if (!beaconForm.master_id && overview.masters.length > 0) {
      setBeaconForm((prev) => ({ ...prev, master_id: overview.masters[0].$id }));
    }
  }, [overview.masters, beaconForm.master_id]);

  useEffect(() => {
    if (!toast) return undefined;
    const t = setTimeout(() => setToast(""), 4500);
    return () => clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    if (sidebarCollapsed) return undefined;
    const handleOutsideClick = (e) => {
      if (sidebarRef.current && !sidebarRef.current.contains(e.target)) {
        setSidebarCollapsed(true);
      }
    };
    document.addEventListener("pointerdown", handleOutsideClick);
    return () => document.removeEventListener("pointerdown", handleOutsideClick);
  }, [sidebarCollapsed]);

  useEffect(() => {
    if (!registerModalOpen && !authModalOpen && !settingsOpen && !accountModalOpen && !resetPwUser) {
      return undefined;
    }
    const onKeyDown = (e) => {
      if (e.key !== "Escape") return;
      if (registerModalOpen) {
        setRegisterCreatingOrg(false);
        setRegisterModalOpen(false);
      }
      if (authModalOpen) setAuthModalOpen(false);
      if (settingsOpen) setSettingsOpen(false);
      if (accountModalOpen) setAccountModalOpen(false);
      if (resetPwUser) setResetPwUser(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [registerModalOpen, authModalOpen, settingsOpen, accountModalOpen, resetPwUser]);

  const orgMap = useMemo(
    () => Object.fromEntries(overview.orgs.map((o) => [o.$id, o])),
    [overview.orgs]
  );
  const entityMap = useMemo(
    () => Object.fromEntries(overview.entities.map((e) => [e.$id, e])),
    [overview.entities]
  );
  const masterMap = useMemo(
    () => Object.fromEntries(overview.masters.map((m) => [m.$id, m])),
    [overview.masters]
  );
  const beaconMap = useMemo(
    () => Object.fromEntries(overview.beacons.map((b) => [b.$id, b])),
    [overview.beacons]
  );
  const userMap = useMemo(
    () => Object.fromEntries((overview.users || []).map((u) => [u.$id, u])),
    [overview.users]
  );

  const visibleBeacons = useMemo(
    () =>
      overview.beacons.filter((b) => {
        if (selectedEntityId && b.entity_id !== selectedEntityId) return false;
        if (selectedUserId) {
          const mst = masterMap[b.master_id];
          if (b.user_id !== selectedUserId && mst?.user_id !== selectedUserId) return false;
        }
        return true;
      }),
    [overview.beacons, selectedEntityId, selectedUserId, masterMap]
  );

  const visibleLogs = useMemo(
    () =>
      overview.logs.filter((l) => {
        if (selectedEntityId && l.entity_id !== selectedEntityId) return false;
        if (selectedUserId) {
          const bcn = beaconMap[l.beacon_id];
          const mst = masterMap[l.master_id];
          if (
            l.user_id !== selectedUserId &&
            bcn?.user_id !== selectedUserId &&
            mst?.user_id !== selectedUserId
          ) {
            return false;
          }
        }
        return true;
      }),
    [overview.logs, selectedEntityId, selectedUserId, beaconMap, masterMap]
  );

  const excursionCount = useMemo(
    () => overview.beacons.filter((b) => b.alert_state === "high" || b.alert_state === "low").length,
    [overview.beacons]
  );

  const onlineMastersCount = useMemo(
    () => overview.masters.filter((m) => m.status === "online").length,
    [overview.masters]
  );

  const activeUser = session?.user || null;
  const effectiveRole = normalizeRole(overview.role || session?.user?.role || "user");
  const isDeveloper = effectiveRole === "developer";
  const isAdmin = effectiveRole === "admin";
  const isSupervisor = effectiveRole === "supervisor";
  const canManageOrgs = isDeveloper;
  const canManageEntities = isDeveloper || isAdmin;
  const canManageDevices = isDeveloper || isAdmin || isSupervisor;
  const canManageUsers = isDeveloper || isAdmin || isSupervisor;
  const canTriggerTelemetry = isDeveloper || isAdmin || isSupervisor;

  const activeOrg =
    orgMap[overview.scoped_org_id || config.activeOrgId] || session?.org || null;
  const activeEntity =
    entityMap[overview.scoped_entity_id || activeUser?.entity_id || ""] ||
    session?.entity ||
    null;

  const visibleNavItems = useMemo(
    () =>
      NAV_ITEMS.filter((item) => {
        if (item.id === "orgs" && !canManageOrgs) return false;
        if (item.id === "team" && !canManageUsers) return false;
        if (item.id === "hardware" && !canManageDevices) return false;
        return true;
      }),
    [canManageOrgs, canManageUsers, canManageDevices]
  );

  useEffect(() => {
    if (!visibleNavItems.some((item) => item.id === tab)) {
      setTab("monitor");
    }
  }, [visibleNavItems, tab]);

  const navigateTab = (nextTab) => {
    setTab(nextTab);
    setMobileMenuOpen(false);
  };

  const openRegisterModal = (step = 1, { entityId = "", bridgeId = "" } = {}) => {
    const allowedStart =
      step === 1 && !canManageEntities ? (canManageDevices ? 2 : 3) : step;
    const defaultOrgId =
      overview.scoped_org_id ||
      entityForm.org_id ||
      config.activeOrgId ||
      (overview.orgs.length === 1 ? overview.orgs[0].$id : "");
    if (defaultOrgId) {
      setEntityForm((p) => ({ ...p, org_id: defaultOrgId }));
    }
    const targetEntityId =
      overview.scoped_entity_id ||
      entityId ||
      dirEntityId ||
      masterForm.entity_id ||
      overview.entities[0]?.$id ||
      "";
    if (targetEntityId) {
      setMasterForm((p) => ({ ...p, entity_id: targetEntityId }));
    }
    const targetBridgeId =
      bridgeId || dirBridgeId || beaconForm.master_id || overview.masters[0]?.$id || "";
    if (targetBridgeId) {
      setBeaconForm((p) => ({ ...p, master_id: targetBridgeId }));
    }
    setRegisterCreatingOrg(false);
    setRegisterStep(allowedStart);
    setRegisterModalOpen(true);
    setMobileMenuOpen(false);
  };

  const handleAuthSubmit = async (e) => {
    e.preventDefault();
    setBusyAction("auth");
    setError("");
    try {
      const data =
        authMode === "login"
          ? await loginAccount(config, {
              email: authForm.email,
              password: authForm.password,
              remember: authForm.remember
            })
          : await registerAccount(config, {
              ...authForm,
              org_name: authMode === "register" ? authForm.org_name : "",
              org_key: authMode === "join" ? authForm.org_key : "",
              claim_developer: authMode === "developer",
              remember: authForm.remember
            });
      setSession({
        token: data.token,
        user: data.user,
        org: data.org || null,
        entity: data.entity || null
      });
      setAuthStatus((prev) => ({
        ...prev,
        has_users: true,
        has_developer: prev.has_developer || data.user?.role === "developer"
      }));
      if (data.org?.$id) {
        const nextCfg = { ...config, activeOrgId: data.org.$id };
        saveColdChainConfig(nextCfg);
        setConfig(nextCfg);
      }
      setAuthModalOpen(false);
      setAuthForm((p) => ({ ...p, password: "" }));
      setToast(
        authMode === "login"
          ? `Signed in as ${data.user.name} (${USER_ROLES[data.user.role]?.label || data.user.role})`
          : `Welcome to ThermaRex, ${data.user.name}!`
      );
      await loadOverview();
    } catch (err) {
      setError(err.message || "Authentication failed");
    } finally {
      setBusyAction("");
    }
  };

  const openAccountModal = () => {
    setProfileForm({
      name: activeUser?.name || "",
      phone: activeUser?.phone || ""
    });
    setPwForm({ current_password: "", new_password: "", confirm_password: "" });
    setAccountModalOpen(true);
    setMobileMenuOpen(false);
  };

  const handleProfileSave = async (e) => {
    e.preventDefault();
    setBusyAction("profile");
    setError("");
    try {
      const res = await updateAuthProfile(config, profileForm);
      setSession((prev) => ({ ...prev, user: res.user }));
      setToast("Profile updated");
      await loadOverview();
    } catch (err) {
      setError(err.message || "Could not update profile");
    } finally {
      setBusyAction("");
    }
  };

  const handlePasswordChange = async (e) => {
    e.preventDefault();
    if (pwForm.new_password !== pwForm.confirm_password) {
      setError("New passwords do not match");
      return;
    }
    setBusyAction("password");
    setError("");
    try {
      await changeAuthPassword(config, {
        current_password: pwForm.current_password,
        new_password: pwForm.new_password
      });
      setPwForm({ current_password: "", new_password: "", confirm_password: "" });
      setToast("Password updated successfully");
    } catch (err) {
      setError(err.message || "Failed to update password");
    } finally {
      setBusyAction("");
    }
  };

  const handleResetUserPassword = async (e) => {
    e.preventDefault();
    if (!resetPwUser) return;
    setBusyAction("reset-pw");
    setError("");
    try {
      await resetTeamPassword(config, {
        user_id: resetPwUser.$id,
        new_password: resetPwForm.new_password
      });
      setToast(`Password reset for ${resetPwUser.name}`);
      setResetPwUser(null);
      setResetPwForm({ new_password: "" });
    } catch (err) {
      setError(err.message || "Failed to reset password");
    } finally {
      setBusyAction("");
    }
  };

  const handleAssignBridgeUser = async (bridgeId, userId) => {
    setBusyAction(`assign-brg-${bridgeId}`);
    setError("");
    try {
      await assignBridgeUser(config, bridgeId, userId);
      setToast(
        userId
          ? `Linked Bridge to ${userMap[userId]?.name || "User"}`
          : "Unlinked Bridge user"
      );
      await loadOverview();
    } catch (err) {
      setError(err.message || "Failed to link Bridge to user");
    } finally {
      setBusyAction("");
    }
  };

  const handleAssignBeaconUser = async (beaconId, userId) => {
    setBusyAction(`assign-bcn-${beaconId}`);
    setError("");
    try {
      await assignBeaconUser(config, beaconId, userId);
      setToast(
        userId
          ? `Linked Beacon to ${userMap[userId]?.name || "User"}`
          : "Unlinked Beacon user"
      );
      await loadOverview();
    } catch (err) {
      setError(err.message || "Failed to link Beacon to user");
    } finally {
      setBusyAction("");
    }
  };

  const handleCreateTeamUser = async (e) => {
    e.preventDefault();
    const resolvedRole = isSupervisor ? "user" : teamForm.role;
    const resolvedOrg =
      resolvedRole === "developer"
        ? ""
        : overview.scoped_org_id ||
          teamForm.org_id ||
          config.activeOrgId ||
          overview.orgs[0]?.$id ||
          "";
    const resolvedEntity =
      resolvedRole === "supervisor" || resolvedRole === "user"
        ? overview.scoped_entity_id || teamForm.entity_id || ""
        : "";

    setBusyAction("team-user");
    setError("");
    try {
      const res = await createTeamUser(config, {
        ...teamForm,
        role: resolvedRole,
        org_id: resolvedOrg,
        entity_id: resolvedEntity
      });
      setToast(
        `Created ${res.user.name} (${USER_ROLES[res.user.role]?.label || res.user.role})`
      );
      setTeamForm((p) => ({ ...p, name: "", email: "", password: "", phone: "+91 " }));
      await loadOverview();
    } catch (err) {
      setError(err.message || "Failed to add user");
    } finally {
      setBusyAction("");
    }
  };

  const handleDeleteTeamUser = async (id) => {
    try {
      await deleteTeamUser(config, id);
      await loadOverview();
    } catch (err) {
      setError(err.message || "Failed to delete user");
    }
  };

  const handleSignOut = () => {
    setSession(clearAuthSession());
    const nextCfg = { ...config, activeOrgId: "" };
    saveColdChainConfig(nextCfg);
    setConfig(nextCfg);
    setToast("Signed out");
    loadOverview();
  };

  const handleOrgSubmit = async (e) => {
    e.preventDefault();
    setBusyAction("org");
    setError("");
    try {
      const res = await registerOrganization(config, orgForm);
      const created = res.org;
      setLatestOrgCreds(created);
      setToast(`Registered organization: ${created.name}`);
      setOrgForm({
        name: "",
        plan_tier: "starter",
        billing_state: "Karnataka",
        gstin: "",
        contact_email: "",
        contact_phone: "+91 "
      });
      if (created?.$id) {
        const nextCfg = { ...config, activeOrgId: created.$id };
        saveColdChainConfig(nextCfg);
        setConfig(nextCfg);
        setEntityForm((p) => ({ ...p, org_id: created.$id }));
      }
      await loadOverview();
    } catch (err) {
      setError(err.message || "Failed to register organization");
    } finally {
      setBusyAction("");
    }
  };

  const handleInlineOrgCreate = async (e) => {
    e.preventDefault();
    setBusyAction("inline-org");
    setError("");
    try {
      const res = await registerOrganization(config, orgForm);
      const created = res.org;
      setLatestOrgCreds(created);
      setToast(`Created organization: ${created.name}`);
      setOrgForm({
        name: "",
        plan_tier: "starter",
        billing_state: "Karnataka",
        gstin: "",
        contact_email: "",
        contact_phone: "+91 "
      });
      await loadOverview();
      if (created?.$id) {
        setEntityForm((p) => ({ ...p, org_id: created.$id }));
      }
      setRegisterCreatingOrg(false);
      setRegisterStep(1);
    } catch (err) {
      setError(err.message || "Failed to create organization");
    } finally {
      setBusyAction("");
    }
  };

  const handleEntitySubmit = async (e) => {
    e.preventDefault();
    const resolvedOrgId =
      overview.scoped_org_id || entityForm.org_id || config.activeOrgId || "";
    if (!resolvedOrgId) {
      setError("Please select or create an Organization first");
      return;
    }
    setBusyAction("entity");
    setError("");
    try {
      const res = await registerEntity(config, {
        ...entityForm,
        org_id: resolvedOrgId
      });
      const created = res.entity;
      setToast(`Registered entity: ${created.name}`);
      setEntityForm((prev) => ({
        ...prev,
        name: "",
        city: "",
        pincode: "",
        address: "",
        contact_name: "",
        contact_phone: "+91 ",
        license_number: ""
      }));
      if (created?.$id) {
        setMasterForm((prev) => ({ ...prev, entity_id: created.$id }));
      }
      await loadOverview();
      setRegisterStep(2);
    } catch (err) {
      setError(err.message || "Failed to register entity");
    } finally {
      setBusyAction("");
    }
  };

  const handleMasterSubmit = async (e) => {
    e.preventDefault();
    setBusyAction("master");
    setError("");
    try {
      const res = await registerMaster(config, masterForm);
      const created = res.bridge || res.master;
      setLatestMasterCreds(created);
      setToast(`Registered Bridge: ${created.name} (${created.device_uid})`);
      setMasterForm((prev) => ({ ...prev, name: "", device_uid: "", user_id: "" }));
      if (created?.$id) {
        setBeaconForm((prev) => ({
          ...prev,
          master_id: created.$id,
          user_id: created.user_id || ""
        }));
      }
      await loadOverview();
      setRegisterStep(3);
    } catch (err) {
      setError(err.message || "Failed to register Bridge");
    } finally {
      setBusyAction("");
    }
  };

  const handleBeaconSubmit = async (e) => {
    e.preventDefault();
    setBusyAction("beacon");
    setError("");
    try {
      const res = await registerBeacon(config, {
        master_id: beaconForm.master_id,
        user_id: beaconForm.user_id,
        name: beaconForm.name,
        mac_address: beaconForm.mac_address,
        model: "Beacon",
        zone_name: beaconForm.zone_name,
        min_temp_c: Number(beaconForm.min_temp_c),
        max_temp_c: Number(beaconForm.max_temp_c)
      });
      setToast(`Registered Beacon: ${res.beacon.name} (${res.beacon.mac_address})`);
      setBeaconForm((prev) => ({ ...prev, name: "", mac_address: "" }));
      await loadOverview();
    } catch (err) {
      setError(err.message || "Failed to register beacon");
    } finally {
      setBusyAction("");
    }
  };

  const handleDeleteRecord = async (kind, id) => {
    await deleteColdChainRecord(config, kind, id);
    await loadOverview();
  };

  const handleSimulatePing = async (beacon, outOfRange = false) => {
    const master = masterMap[beacon.master_id];
    if (!master) {
      setError("Parent Bridge not found for this beacon");
      return;
    }
    const minT = Number(beacon.min_temp_c ?? 2);
    const maxT = Number(beacon.max_temp_c ?? 8);
    const mid = Number(((minT + maxT) / 2).toFixed(2));
    const sampleTemp = outOfRange
      ? Number((maxT + 3.4).toFixed(2))
      : Number((mid + (Math.random() - 0.5) * 0.8).toFixed(2));
    const sampleHum = Math.round(48 + Math.random() * 16);
    const sampleRssi = Math.round(-56 - Math.random() * 20);

    setBusyAction(`ping-${beacon.$id}`);
    setError("");
    try {
      await sendTestTelemetry(config, {
        master,
        beacon,
        temperatureC: sampleTemp,
        humidity: sampleHum,
        rssi: sampleRssi
      });
      setToast(`Ingested ${sampleTemp} °C (${sampleHum}% RH) for ${beacon.name}`);
      await loadOverview();
    } catch (err) {
      setError(err.message || "Telemetry ingest failed");
    } finally {
      setBusyAction("");
    }
  };

  const handleExportCsv = () => {
    const headers = [
      "Recorded At (IST)",
      "Organization",
      "Entity",
      "City",
      "Bridge UID",
      "Beacon Name",
      "Beacon MAC",
      "Temp (C)",
      "Humidity (%)",
      "RSSI (dBm)",
      "Alert State"
    ];
    const rows = visibleLogs.map((log) => {
      const org = orgMap[log.org_id]?.name || log.org_id || "Direct";
      const ent = entityMap[log.entity_id];
      const mst = masterMap[log.master_id];
      const bcn = beaconMap[log.beacon_id];
      return [
        formatIstTime(log.recorded_at),
        org,
        ent?.name || log.entity_id,
        ent?.city || "",
        mst?.device_uid || log.master_id,
        bcn?.name || log.beacon_id,
        log.mac_address || bcn?.mac_address || "",
        log.temperature_c,
        log.humidity ?? "",
        log.rssi ?? "",
        log.alert_state || (log.in_range ? "ok" : "excursion")
      ]
        .map((v) => `"${String(v ?? "").replace(/"/g, '""')}"`)
        .join(",");
    });
    const csv = [headers.join(","), ...rows].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `thermarex-audit-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleSelectOrg = (nextOrgId) => {
    setDirEntityId("");
    setDirBridgeId("");
    const nextCfg = { ...config, activeOrgId: nextOrgId };
    saveColdChainConfig(nextCfg);
    setConfig(nextCfg);
    setSelectedEntityId("");
    setEntityForm((p) => ({ ...p, org_id: nextOrgId }));
  };

  const openBackendSettings = () => {
    setMobileMenuOpen(false);
    setCfgDraft(config);
    setSettingsOpen(true);
  };

  const saveSettings = (e) => {
    e.preventDefault();
    const cleaned = {
      ...cfgDraft,
      backendUrl: cfgDraft.backendUrl.trim() || COLDCHAIN_DEFAULTS.backendUrl,
      readSecret: cfgDraft.readSecret.trim(),
      deviceSecret: cfgDraft.deviceSecret.trim(),
      orgKey: (cfgDraft.orgKey || "").trim()
    };
    saveColdChainConfig(cleaned);
    setConfig(cleaned);
    setSettingsOpen(false);
  };

  const activeNavLabel = NAV_ITEMS.find((n) => n.id === tab)?.label || "Live Monitor";

  return {
    config,
    setConfig,
    cfgDraft,
    setCfgDraft,
    session,
    tab,
    sidebarCollapsed,
    setSidebarCollapsed,
    sidebarRef,
    analyticsBeaconId,
    setAnalyticsBeaconId,
    registerModalOpen,
    setRegisterModalOpen,
    registerStep,
    setRegisterStep,
    registerCreatingOrg,
    setRegisterCreatingOrg,
    mobileMenuOpen,
    setMobileMenuOpen,
    overview,
    selectedEntityId,
    setSelectedEntityId,
    selectedUserId,
    setSelectedUserId,
    dirEntityId,
    setDirEntityId,
    dirBridgeId,
    setDirBridgeId,
    loading,
    busyAction,
    error,
    setError,
    toast,
    setToast,
    settingsOpen,
    setSettingsOpen,
    authModalOpen,
    setAuthModalOpen,
    accountModalOpen,
    setAccountModalOpen,
    authStatus,
    authMode,
    setAuthMode,
    latestMasterCreds,
    latestOrgCreds,
    authForm,
    setAuthForm,
    profileForm,
    setProfileForm,
    pwForm,
    setPwForm,
    resetPwUser,
    setResetPwUser,
    resetPwForm,
    setResetPwForm,
    teamForm,
    setTeamForm,
    orgForm,
    setOrgForm,
    entityForm,
    setEntityForm,
    masterForm,
    setMasterForm,
    beaconForm,
    setBeaconForm,
    orgMap,
    entityMap,
    masterMap,
    beaconMap,
    userMap,
    visibleBeacons,
    visibleLogs,
    excursionCount,
    onlineMastersCount,
    activeUser,
    effectiveRole,
    isDeveloper,
    isAdmin,
    isSupervisor,
    canManageOrgs,
    canManageEntities,
    canManageDevices,
    canManageUsers,
    canTriggerTelemetry,
    activeOrg,
    activeEntity,
    visibleNavItems,
    activeNavLabel,
    loadOverview,
    navigateTab,
    openRegisterModal,
    handleAuthSubmit,
    openAccountModal,
    handleProfileSave,
    handlePasswordChange,
    handleResetUserPassword,
    handleAssignBridgeUser,
    handleAssignBeaconUser,
    handleCreateTeamUser,
    handleDeleteTeamUser,
    handleSignOut,
    handleOrgSubmit,
    handleInlineOrgCreate,
    handleEntitySubmit,
    handleMasterSubmit,
    handleBeaconSubmit,
    handleDeleteRecord,
    handleSimulatePing,
    handleExportCsv,
    handleSelectOrg,
    openBackendSettings,
    saveSettings
  };
}

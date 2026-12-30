import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { setUiModeFlag } from "../config/featureFlags";
import { THEME_OPTIONS } from "../config/theme";
import {
  COLDCHAIN_DEFAULTS,
  ENTITY_TYPES,
  INDIAN_STATES,
  ORG_PLANS,
  TEMP_PRESETS,
  USER_ROLES,
  assignBeaconUser,
  assignBridgeUser,
  changeAuthPassword,
  clearAuthSession,
  computeDemoSample,
  createTeamUser,
  deleteColdChainRecord,
  deleteTeamUser,
  fetchAuthStatus,
  fetchColdChainOverview,
  fetchCurrentAccount,
  formatIstTime,
  getRssiQuality,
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
  syncColdChainTables,
  syncDemoToAppwrite,
  updateAuthProfile
} from "../utils/coldChainApi";
import "./coldchain.css";

const NAV_ITEMS = [
  { id: "monitor", label: "Live Monitor", icon: "🌡️" },
  { id: "analytics", label: "Analytics", icon: "📊" },
  { id: "register", label: "Register Fleet", icon: "➕" },
  { id: "orgs", label: "Organizations", icon: "🏢" },
  { id: "team", label: "Team & Access", icon: "👥" },
  { id: "logs", label: "Audit Logs", icon: "📋" },
  { id: "hardware", label: "Bridge & Beacon Setup", icon: "📡" }
];

function getInitials(name, fallback = "MX") {
  const parts = String(name || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (!parts.length) return fallback;
  return (parts[0][0] + (parts[1]?.[0] || "")).toUpperCase();
}

export default function ColdChainApp({
  needRefresh,
  onUpdateSW,
  onSwitchUi,
  themePref = "system",
  onThemeChange
}) {
  const [config, setConfig] = useState(loadColdChainConfig);
  const [session, setSession] = useState(loadAuthSession);
  const [tab, setTab] = useState("monitor");
  const [sidebarCollapsed, setSidebarCollapsed] = useState(true);
  const sidebarRef = useRef(null);
  const [analyticsBeaconId, setAnalyticsBeaconId] = useState("");
  const [registerModalOpen, setRegisterModalOpen] = useState(false);
  const [registerStep, setRegisterStep] = useState(1);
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
  const [demoMode, setDemoMode] = useState(false);
  const demoTickRef = useRef(0);
  const demoTickInFlightRef = useRef(false);
  const [loading, setLoading] = useState(false);
  const [busyAction, setBusyAction] = useState("");
  const [error, setError] = useState("");
  const [toast, setToast] = useState("");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [accountModalOpen, setAccountModalOpen] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [authStatus, setAuthStatus] = useState({
    checked: false,
    has_users: true,
    has_developer: true
  });
  const [authMode, setAuthMode] = useState("login"); // "login" | "register" | "join" | "developer"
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
  const [resetPwValue, setResetPwValue] = useState("");

  const [teamForm, setTeamForm] = useState({
    name: "",
    email: "",
    phone: "+91 ",
    password: "",
    role: "supervisor",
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
    if (!session?.token && !demoMode) return;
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
        role: normalizeRole(data.role || session?.user?.role || "developer"),
        scoped_org_id: data.scoped_org_id || "",
        scoped_entity_id: data.scoped_entity_id || ""
      });
      setError("");
    } catch (err) {
      setError(err.message || "Could not load telemetry data");
    } finally {
      setLoading(false);
    }
  }, [config, demoMode, session?.token, session?.user?.role]);

  const sendNextDemoTelemetry = useCallback(async () => {
    if (demoTickInFlightRef.current || !overview.beacons.length) return;
    const beacon = overview.beacons[demoTickRef.current % overview.beacons.length];
    const master = overview.masters.find((m) => m.$id === beacon?.master_id);
    if (!beacon || !master) return;
    demoTickRef.current += 1;
    const sample = computeDemoSample(beacon, demoTickRef.current);
    demoTickInFlightRef.current = true;
    try {
      await sendTestTelemetry(config, {
        master,
        beacon,
        temperatureC: sample.temperatureC,
        humidity: sample.humidity,
        rssi: sample.rssi
      });
      await loadOverview();
    } catch (err) {
      setError(err.message || "Demo telemetry push failed");
    } finally {
      demoTickInFlightRef.current = false;
    }
  }, [config, overview.beacons, overview.masters, loadOverview]);

  useEffect(() => {
    if (!demoMode || !overview.beacons.length) return undefined;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") {
        sendNextDemoTelemetry();
      }
    }, 4000);
    return () => clearInterval(timer);
  }, [demoMode, overview.beacons.length, sendNextDemoTelemetry]);

  const toggleDemoMode = () => {
    if (!demoMode) {
      demoTickRef.current = 0;
      setDemoMode(true);
      setError("");
      setToast("Demo Mode active — click Demo Sync to insert sample fleet into Appwrite");
      loadOverview();
    } else {
      setDemoMode(false);
      setToast("Demo Mode turned off");
    }
  };

  const handleDemoSync = async () => {
    setBusyAction("demo-sync");
    setError("");
    try {
      const res = await syncDemoToAppwrite(config, {
        role: normalizeRole(overview.role || session?.user?.role || "developer"),
        overview
      });
      const c = res?.created || {};
      setToast(
        `Appwrite synced: +${c.orgs || 0} orgs, +${c.entities || 0} entities, +${c.bridges || 0} bridges, +${c.beacons || 0} beacons, +${c.logs || 0} logs`
      );
      await loadOverview();
    } catch (err) {
      setError(err.message || "Demo sync to Appwrite failed");
    } finally {
      setBusyAction("");
    }
  };

  const handleDemoBurst = async (count = 4) => {
    if (!overview.beacons.length) {
      setToast("No Beacons yet — click Demo Sync first to insert demo fleet into Appwrite");
      return;
    }
    setBusyAction("demo-burst");
    setError("");
    try {
      let sent = 0;
      for (let i = 0; i < count; i += 1) {
        const beacon = overview.beacons[(demoTickRef.current + i) % overview.beacons.length];
        const master = overview.masters.find((m) => m.$id === beacon?.master_id);
        if (!beacon || !master) continue;
        demoTickRef.current += 1;
        const sample = computeDemoSample(beacon, demoTickRef.current);
        await sendTestTelemetry(config, {
          master,
          beacon,
          temperatureC: sample.temperatureC,
          humidity: sample.humidity,
          rssi: sample.rssi
        });
        sent += 1;
      }
      setToast(`Inserted ${sent} telemetry readings into Appwrite`);
      await loadOverview();
    } catch (err) {
      setError(err.message || "Failed to push demo telemetry");
    } finally {
      setBusyAction("");
    }
  };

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
          setAuthForm((p) => ({
            ...p,
            name: p.name || "Siddartha Suthraye",
            email: p.email || "siddartha@monitorx.in"
          }));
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
    if (!session?.token || demoMode) return undefined;
    loadOverview();
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") {
        loadOverview();
      }
    }, 15000);
    return () => clearInterval(timer);
  }, [loadOverview, session?.token, demoMode]);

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
      if (registerModalOpen) setRegisterModalOpen(false);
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
  const effectiveRole = normalizeRole(
    overview.role || session?.user?.role || (demoMode ? "developer" : "user")
  );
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
      setShowPassword(false);
      setAuthForm((p) => ({ ...p, password: "" }));
      setToast(
        authMode === "login"
          ? `Signed in as ${data.user.name} (${USER_ROLES[data.user.role]?.label || data.user.role})`
          : `Welcome to monitorX, ${data.user.name}!`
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
        new_password: resetPwValue
      });
      setToast(`Password reset for ${resetPwUser.name}`);
      setResetPwUser(null);
      setResetPwValue("");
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

  const handleEntitySubmit = async (e) => {
    e.preventDefault();
    setBusyAction("entity");
    setError("");
    try {
      const res = await registerEntity(config, {
        ...entityForm,
        org_id: entityForm.org_id || config.activeOrgId || overview.scoped_org_id || ""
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

  const handleRefresh = () => {
    loadOverview();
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
      "Status"
    ];
    const rows = visibleLogs.map((log) => {
      const org = orgMap[log.org_id];
      const ent = entityMap[log.entity_id];
      const mst = masterMap[log.master_id];
      const bcn = beaconMap[log.beacon_id];
      return [
        formatIstTime(log.recorded_at),
        org?.name || log.org_id || "Direct",
        ent?.name || log.entity_id,
        ent?.city || "",
        mst?.device_uid || log.master_id,
        bcn?.name || log.beacon_id,
        log.mac_address || bcn?.mac_address || "",
        log.temperature_c,
        log.humidity ?? "",
        log.rssi ?? "",
        log.in_range ? "IN_RANGE" : "EXCURSION"
      ]
        .map((v) => `"${String(v ?? "").replace(/"/g, '""')}"`)
        .join(",");
    });
    const csv = [headers.join(","), ...rows].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `monitorx-audit-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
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

  const settingsModal = settingsOpen ? (
    <div className="modal-backdrop" onClick={() => setSettingsOpen(false)}>
      <form
        className="modal-card"
        onClick={(e) => e.stopPropagation()}
        onSubmit={saveSettings}
      >
        <div className="modal-header panel-header">
          <div>
            <h2>monitorX Backend Settings</h2>
            <p className="modal-subtitle">
              Connect to your Appwrite Function or toggle Local Sandbox
            </p>
          </div>
          <button
            className="btn btn-sm btn-ghost"
            type="button"
            onClick={() => setSettingsOpen(false)}
          >
            Close
          </button>
        </div>
        <div className="modal-body">
          <label className="field">
            <span>Appwrite Function Base URL</span>
            <input
              type="url"
              required
              value={cfgDraft.backendUrl}
              onChange={(e) => setCfgDraft((p) => ({ ...p, backendUrl: e.target.value }))}
              placeholder="https://monitorx.sgp.appwrite.run"
            />
          </label>
          <label className="field">
            <span>Mode</span>
            <select
              value={cfgDraft.sandboxMode ? "sandbox" : "live"}
              onChange={(e) =>
                setCfgDraft((p) => ({
                  ...p,
                  sandboxMode: e.target.value === "sandbox"
                }))
              }
            >
              <option value="live">Live Appwrite Backend</option>
              <option value="sandbox">Local Browser Sandbox</option>
            </select>
          </label>
          <label className="field">
            <span>Organization Key (x-org-key, optional tenant lock)</span>
            <input
              type="password"
              value={cfgDraft.orgKey || ""}
              onChange={(e) => setCfgDraft((p) => ({ ...p, orgKey: e.target.value }))}
              placeholder="org_... (leave blank for signed-in developer)"
            />
          </label>
          <label className="field">
            <span>Read Secret (optional, if READ_SECRET is set)</span>
            <input
              type="password"
              value={cfgDraft.readSecret}
              onChange={(e) => setCfgDraft((p) => ({ ...p, readSecret: e.target.value }))}
            />
          </label>
          <label className="field">
            <span>Global Bridge Secret (optional, for Test Ping fallback)</span>
            <input
              type="password"
              value={cfgDraft.deviceSecret}
              onChange={(e) =>
                setCfgDraft((p) => ({ ...p, deviceSecret: e.target.value }))
              }
            />
          </label>
          <div className="advanced-actions">
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              onClick={async () => {
                try {
                  await syncColdChainTables(cfgDraft);
                  setToast("monitorX Appwrite tables & columns synced!");
                } catch (err) {
                  setError(err.message || "Schema sync failed");
                }
              }}
            >
              Sync Appwrite Tables
            </button>
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              onClick={() => setCfgDraft({ ...COLDCHAIN_DEFAULTS })}
            >
              Reset Defaults
            </button>
          </div>
        </div>
        <div className="modal-actions">
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => setSettingsOpen(false)}
          >
            Cancel
          </button>
          <button type="submit" className="btn btn-accent">
            Save &amp; Sync
          </button>
        </div>
      </form>
    </div>
  ) : null;

  if (!activeUser && !demoMode) {
    const showDevSetup = authStatus.checked && !authStatus.has_developer;
    return (
      <div className="cc-login-page">
        <header className="cc-login-topbar">
          <div className="cc-brand">
            <span className="cc-brand-mark">mX</span>
            <span>
              monitor<span className="cc-brand-light">X</span>
            </span>
          </div>
          <div className="cc-topbar-right">
            <div className="theme-switch" role="group" aria-label="Theme">
              {THEME_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  className={`theme-btn ${themePref === opt.value ? "active" : ""}`}
                  onClick={() => onThemeChange?.(opt.value)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              onClick={() => {
                setCfgDraft(config);
                setSettingsOpen(true);
              }}
            >
              Backend &amp; Sandbox
            </button>
            <button type="button" className="btn btn-sm btn-accent" onClick={toggleDemoMode}>
              Try Demo Mode
            </button>
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              onClick={() => {
                setUiModeFlag("radar");
                onSwitchUi?.("radar");
              }}
            >
              Radar UI
            </button>
          </div>
        </header>

        <main className="cc-login-shell">
          <div>
            <p className="cc-eyebrow" style={{ marginBottom: "4px" }}>
              Organizations · Entities · Bridges · Beacons
            </p>
            <h1 style={{ margin: 0, fontSize: "1.45rem" }}>
              {authMode === "developer"
                ? "Initial Developer Setup"
                : authMode === "register"
                  ? "Create Organization"
                  : "Sign in to monitorX"}
            </h1>
            <p className="muted" style={{ margin: "6px 0 0", fontSize: "0.84rem" }}>
              Role-based access for Developer (all orgs), Org Admin (full org), Supervisor
              (entity), and Users.
            </p>
          </div>

          {showDevSetup && (
            <div className="cc-dev-callout">
              <strong>No Developer account exists yet</strong>
              <span>
                Claim your initial <strong>Developer</strong> login now to manage all
                organizations, entities, bridges, beacons, and team roles.
              </span>
            </div>
          )}

          {error && (
            <div className="error-banner">
              <span>{error}</span>
            </div>
          )}

          <div
            className="cc-auth-tabs"
            style={{ gridTemplateColumns: showDevSetup ? "repeat(4, 1fr)" : "repeat(3, 1fr)" }}
          >
            {showDevSetup && (
              <button
                type="button"
                className={`cc-auth-tab ${authMode === "developer" ? "active" : ""}`}
                onClick={() => setAuthMode("developer")}
              >
                Developer
              </button>
            )}
            <button
              type="button"
              className={`cc-auth-tab ${authMode === "login" ? "active" : ""}`}
              onClick={() => setAuthMode("login")}
            >
              Sign In
            </button>
            <button
              type="button"
              className={`cc-auth-tab ${authMode === "register" ? "active" : ""}`}
              onClick={() => setAuthMode("register")}
            >
              New Org
            </button>
            <button
              type="button"
              className={`cc-auth-tab ${authMode === "join" ? "active" : ""}`}
              onClick={() => setAuthMode("join")}
            >
              Join Org
            </button>
          </div>

          <form className="cc-form" onSubmit={handleAuthSubmit}>
            {authMode !== "login" && (
              <>
                <label className="field">
                  <span>Full Name *</span>
                  <input
                    type="text"
                    required
                    value={authForm.name}
                    onChange={(e) => setAuthForm((p) => ({ ...p, name: e.target.value }))}
                    placeholder="Siddartha Suthraye"
                  />
                </label>
                <label className="field">
                  <span>Phone (+91)</span>
                  <input
                    type="tel"
                    value={authForm.phone}
                    onChange={(e) => setAuthForm((p) => ({ ...p, phone: e.target.value }))}
                    placeholder="+91 9876543210"
                  />
                </label>
              </>
            )}

            <label className="field">
              <span>Email *</span>
              <input
                type="email"
                required
                value={authForm.email}
                onChange={(e) => setAuthForm((p) => ({ ...p, email: e.target.value }))}
                placeholder="siddartha@monitorx.in"
              />
            </label>

            <label className="field">
              <span>Password * {authMode !== "login" ? "(min 6 chars)" : ""}</span>
              <div className="cc-pw-wrap">
                <input
                  type={showPassword ? "text" : "password"}
                  required
                  minLength={authMode !== "login" ? 6 : undefined}
                  value={authForm.password}
                  onChange={(e) => setAuthForm((p) => ({ ...p, password: e.target.value }))}
                  placeholder="••••••••"
                />
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  onClick={() => setShowPassword((v) => !v)}
                >
                  {showPassword ? "Hide" : "Show"}
                </button>
              </div>
            </label>

            {authMode === "join" && (
              <label className="field">
                <span>Organization Key (org_...) *</span>
                <input
                  type="text"
                  required
                  value={authForm.org_key}
                  onChange={(e) => setAuthForm((p) => ({ ...p, org_key: e.target.value }))}
                  placeholder="org_..."
                />
              </label>
            )}

            {authMode === "register" && (
              <>
                <label className="field">
                  <span>Organization Name *</span>
                  <input
                    type="text"
                    required
                    value={authForm.org_name}
                    onChange={(e) => setAuthForm((p) => ({ ...p, org_name: e.target.value }))}
                    placeholder="e.g. Apollo Healthcare South"
                  />
                </label>
                <div className="field-row">
                  <label className="field">
                    <span>Plan</span>
                    <select
                      value={authForm.plan_tier}
                      onChange={(e) =>
                        setAuthForm((p) => ({ ...p, plan_tier: e.target.value }))
                      }
                    >
                      {ORG_PLANS.map((pl) => (
                        <option key={pl.value} value={pl.value}>
                          {pl.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="field">
                    <span>State</span>
                    <select
                      value={authForm.billing_state}
                      onChange={(e) =>
                        setAuthForm((p) => ({ ...p, billing_state: e.target.value }))
                      }
                    >
                      {INDIAN_STATES.map((st) => (
                        <option key={st} value={st}>
                          {st}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              </>
            )}

            <label className="cc-inline-check">
              <input
                type="checkbox"
                checked={authForm.remember}
                onChange={(e) => setAuthForm((p) => ({ ...p, remember: e.target.checked }))}
              />
              <span>Keep me signed in on this device</span>
            </label>

            <button type="submit" className="btn btn-accent" disabled={busyAction === "auth"}>
              {busyAction === "auth"
                ? "Please wait..."
                : authMode === "developer"
                  ? "Claim Initial Developer & Sign In"
                  : authMode === "register"
                    ? "Create Organization & Admin Account"
                    : authMode === "join"
                      ? "Join Organization"
                      : "Sign In"}
            </button>
          </form>

          <div className="cc-login-footer">
            <span className="muted" style={{ fontSize: "0.76rem" }}>
              {config.sandboxMode ? "Local Sandbox Active" : `API: ${config.backendUrl}`}
            </span>
            <button type="button" className="btn btn-sm btn-ghost" onClick={toggleDemoMode}>
              Preview in Demo Mode →
            </button>
          </div>
        </main>

        <footer style={{ textAlign: "center", fontSize: "0.75rem" }} className="muted">
          monitorX · Multi-Organization Bridge &amp; Beacon Telemetry Platform
        </footer>
        {accountModalOpen && activeUser && (
        <div className="modal-backdrop" onClick={() => setAccountModalOpen(false)}>
          <div className="modal-card cc-modal-wide" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header panel-header">
              <div>
                <h2>Account &amp; Linked Hardware</h2>
                <p className="modal-subtitle">
                  {activeUser.email} ·{" "}
                  {USER_ROLES[effectiveRole]?.label || effectiveRole}
                  {activeOrg ? ` · ${activeOrg.name}` : ""}
                  {activeEntity ? ` · ${activeEntity.name}` : ""}
                </p>
              </div>
              <button
                className="btn btn-sm btn-ghost"
                type="button"
                onClick={() => setAccountModalOpen(false)}
              >
                Close
              </button>
            </div>
            <div className="modal-body">
              <div className="cc-dev-callout">
                <strong>Linked Hardware Summary</strong>
                <span>
                  Bridges assigned to you:{" "}
                  <strong>
                    {overview.masters.filter((m) => m.user_id === activeUser.$id).length}
                  </strong>{" "}
                  · Beacons assigned to you:{" "}
                  <strong>
                    {overview.beacons.filter((b) => b.user_id === activeUser.$id).length}
                  </strong>
                </span>
              </div>

              <form className="cc-form" onSubmit={handleProfileSave}>
                <strong style={{ fontSize: "0.86rem" }}>Profile Details</strong>
                <div className="field-row">
                  <label className="field">
                    <span>Full Name *</span>
                    <input
                      type="text"
                      required
                      value={profileForm.name}
                      onChange={(e) =>
                        setProfileForm((p) => ({ ...p, name: e.target.value }))
                      }
                    />
                  </label>
                  <label className="field">
                    <span>Phone (+91)</span>
                    <input
                      type="tel"
                      value={profileForm.phone}
                      onChange={(e) =>
                        setProfileForm((p) => ({ ...p, phone: e.target.value }))
                      }
                    />
                  </label>
                </div>
                <button
                  type="submit"
                  className="btn btn-sm btn-accent"
                  disabled={busyAction === "profile"}
                >
                  {busyAction === "profile" ? "Saving..." : "Update Profile"}
                </button>
              </form>

              <form
                className="cc-form"
                style={{ paddingTop: "10px", borderTop: "1px solid var(--border-subtle)" }}
                onSubmit={handlePasswordChange}
              >
                <strong style={{ fontSize: "0.86rem" }}>Change Password</strong>
                <label className="field">
                  <span>Current Password *</span>
                  <input
                    type="password"
                    required
                    value={pwForm.current_password}
                    onChange={(e) =>
                      setPwForm((p) => ({ ...p, current_password: e.target.value }))
                    }
                  />
                </label>
                <div className="field-row">
                  <label className="field">
                    <span>New Password (min 6 chars) *</span>
                    <input
                      type="password"
                      required
                      minLength={6}
                      value={pwForm.new_password}
                      onChange={(e) =>
                        setPwForm((p) => ({ ...p, new_password: e.target.value }))
                      }
                    />
                  </label>
                  <label className="field">
                    <span>Confirm New Password *</span>
                    <input
                      type="password"
                      required
                      minLength={6}
                      value={pwForm.confirm_password}
                      onChange={(e) =>
                        setPwForm((p) => ({ ...p, confirm_password: e.target.value }))
                      }
                    />
                  </label>
                </div>
                <div className="cc-flow-actions">
                  <button
                    type="button"
                    className="btn btn-sm btn-danger"
                    onClick={() => {
                      setAccountModalOpen(false);
                      handleSignOut();
                    }}
                  >
                    Sign Out
                  </button>
                  <button
                    type="submit"
                    className="btn btn-sm btn-accent"
                    disabled={busyAction === "password"}
                  >
                    {busyAction === "password" ? "Updating..." : "Update Password"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {resetPwUser && (
        <div className="modal-backdrop" onClick={() => setResetPwUser(null)}>
          <form
            className="modal-card"
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleResetUserPassword}
          >
            <div className="modal-header panel-header">
              <div>
                <h2>Reset Password</h2>
                <p className="modal-subtitle">
                  Set a new password for {resetPwUser.name} ({resetPwUser.email})
                </p>
              </div>
              <button
                className="btn btn-sm btn-ghost"
                type="button"
                onClick={() => setResetPwUser(null)}
              >
                Close
              </button>
            </div>
            <div className="modal-body">
              <label className="field">
                <span>New Password (min 6 chars) *</span>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={resetPwValue}
                  onChange={(e) => setResetPwValue(e.target.value)}
                  placeholder="••••••••"
                />
              </label>
            </div>
            <div className="modal-actions">
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => setResetPwUser(null)}
              >
                Cancel
              </button>
              <button
                type="submit"
                className="btn btn-accent"
                disabled={busyAction === "reset-pw"}
              >
                {busyAction === "reset-pw" ? "Saving..." : "Save Password"}
              </button>
            </div>
          </form>
        </div>
      )}

      {settingsModal}
      </div>
    );
  }

  return (
    <div className={`cc-layout ${sidebarCollapsed ? "collapsed" : ""}`}>
      <div
        className={`cc-sidebar-scrim ${mobileMenuOpen ? "open" : ""}`}
        onClick={() => setMobileMenuOpen(false)}
      />

      <aside
        ref={sidebarRef}
        className={`cc-sidebar ${mobileMenuOpen ? "open" : ""}`}
        onMouseEnter={() => setSidebarCollapsed(false)}
      >
        <div className="cc-sidebar-head">
          <button
            type="button"
            className="cc-brand"
            title="monitorX"
            onClick={() => navigateTab("monitor")}
          >
            <span className="cc-brand-mark">mX</span>
            <span className="cc-brand-text">
              monitor<span className="cc-brand-light">X</span>
            </span>
          </button>
        </div>

        <button
          type="button"
          className="cc-profile-switch"
          title={activeUser ? `${activeUser.name} (${USER_ROLES[effectiveRole]?.label || effectiveRole}) — Account & Security` : "Sign In"}
          onClick={() => {
            setMobileMenuOpen(false);
            if (!activeUser) {
              setAuthModalOpen(true);
            } else {
              openAccountModal();
            }
          }}
        >
          <span className="cc-avatar">
            {getInitials(activeUser?.name || activeOrg?.name || "IN")}
          </span>
          <span className="cc-profile-copy">
            <strong>{activeUser ? activeUser.name : "Sign In / Register"}</strong>
            <span>
              {isDeveloper
                ? `Developer · ${activeOrg ? activeOrg.name : "All Organizations"}`
                : isSupervisor
                  ? `Supervisor · ${activeEntity?.name || "Assigned Entity"}`
                  : activeOrg
                    ? `${USER_ROLES[effectiveRole]?.label || effectiveRole} · ${activeOrg.name}`
                    : USER_ROLES[effectiveRole]?.label || "monitorX"}
            </span>
          </span>
        </button>

        <div className="cc-nav-label">Workspace</div>
        <nav className="cc-nav" aria-label="Primary Navigation">
          {visibleNavItems.map((item) => {
            const count =
              item.id === "monitor"
                ? visibleBeacons.length
                : item.id === "orgs"
                  ? overview.orgs.length
                  : item.id === "team"
                    ? (overview.users || []).length
                    : item.id === "logs"
                      ? visibleLogs.length
                      : null;
            return (
              <button
                key={item.id}
                type="button"
                title={item.label}
                className={`cc-nav-item ${tab === item.id ? "active" : ""}`}
                onClick={() => navigateTab(item.id)}
              >
                <span>{item.icon}</span>
                <span className="cc-nav-text">{item.label}</span>
                {count !== null && (
                  <span
                    className={`cc-nav-count ${
                      item.id === "monitor" && excursionCount > 0 ? "alert" : ""
                    }`}
                  >
                    {count}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="cc-sidebar-bottom">
          <div className="cc-support-card">
            <strong>Schedule M · Custom Thresholds</strong>
            <p>
              Configure per-Beacon Min/Max °C limits and export IST audit CSV logs across India.
            </p>
            <button type="button" onClick={() => navigateTab("hardware")}>
              Bridge &amp; Beacon Guide →
            </button>
          </div>

          <div className="cc-nav">
            <button
              type="button"
              title="Backend & Sandbox"
              className="cc-nav-item"
              onClick={() => {
                setMobileMenuOpen(false);
                setCfgDraft(config);
                setSettingsOpen(true);
              }}
            >
              <span>⚙️</span>
              <span className="cc-nav-text">Backend &amp; Sandbox</span>
            </button>
            <button
              type="button"
              title="Switch to Radar UI"
              className="cc-nav-item"
              onClick={() => {
                setUiModeFlag("radar");
                onSwitchUi?.("radar");
              }}
            >
              <span>🎯</span>
              <span className="cc-nav-text">Switch to Radar UI</span>
            </button>
          </div>

          <div className="cc-sidebar-footer">
            <span className="cc-footer-label">
              {demoMode ? "Demo Live" : config.sandboxMode ? "Sandbox Mode" : "Appwrite India"}
            </span>
            {activeUser ? (
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                title="Sign Out"
                onClick={handleSignOut}
              >
                {sidebarCollapsed ? "⎋" : "Sign Out"}
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-sm btn-accent"
                title="Sign In"
                onClick={() => setAuthModalOpen(true)}
              >
                {sidebarCollapsed ? "→" : "Sign In"}
              </button>
            )}
          </div>
        </div>
      </aside>

      <div className="cc-main-area">
        <header className="cc-topbar">
          <div className="cc-topbar-left">
            <button
              type="button"
              className="cc-mobile-menu-btn"
              aria-label="Open menu"
              onClick={() => setMobileMenuOpen(true)}
            >
              ☰
            </button>
            <div className="cc-breadcrumb">
              monitorX <span>/</span> <strong>{activeNavLabel}</strong>
            </div>
          </div>

          <div className="cc-topbar-right">
            <select
              aria-label="Select Organization"
              disabled={!isDeveloper || Boolean(overview.scoped_org_id)}
              value={overview.scoped_org_id || config.activeOrgId || ""}
              onChange={(e) => {
                const nextOrgId = e.target.value;
                setDirEntityId("");
                setDirBridgeId("");
                const nextCfg = { ...config, activeOrgId: nextOrgId };
                saveColdChainConfig(nextCfg);
                setConfig(nextCfg);
                setSelectedEntityId("");
                setEntityForm((p) => ({ ...p, org_id: nextOrgId }));
              }}
              style={{
                background: "var(--input-bg)",
                color: "var(--text)",
                border: "1px solid var(--border-subtle)",
                borderRadius: "10px",
                padding: "6px 10px",
                fontSize: "0.8rem"
              }}
            >
              {isDeveloper && (
                <option value="">All Organizations ({overview.orgs.length})</option>
              )}
              {overview.orgs.map((org) => (
                <option key={org.$id} value={org.$id}>
                  {org.name} ({org.plan_tier || "starter"})
                </option>
              ))}
            </select>

            <span className={`cc-role-badge ${effectiveRole}`}>
              {USER_ROLES[effectiveRole]?.label || effectiveRole}
            </span>

            <div className="theme-switch" role="group" aria-label="Theme">
              {THEME_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  className={`theme-btn ${themePref === opt.value ? "active" : ""}`}
                  onClick={() => onThemeChange?.(opt.value)}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              className={`btn btn-sm ${demoMode ? "btn-accent" : "btn-ghost"}`}
              onClick={toggleDemoMode}
            >
              {demoMode ? "Demo: On" : "Demo"}
            </button>

            {demoMode && (
              <button
                type="button"
                className="btn btn-sm btn-accent"
                disabled={busyAction === "demo-sync"}
                onClick={handleDemoSync}
              >
                {busyAction === "demo-sync" ? "Syncing..." : "Demo Sync"}
              </button>
            )}

            <span
              className={`pill ${
                demoMode || config.sandboxMode
                  ? "pill-demo"
                  : error
                    ? "pill-error"
                    : "pill-live"
              }`}
            >
              {demoMode ? "DEMO → APPWRITE" : config.sandboxMode ? "SANDBOX" : error ? "OFFLINE" : "LIVE"}
            </span>
          </div>
        </header>

        <main className="cc-content">
          {demoMode && (
            <div className="cc-demo-bar">
              <div>
                <strong>Demo Mode (Appwrite TablesDB)</strong>{" "}
                <span className="muted" style={{ fontSize: "0.8rem" }}>
                  Click Demo Sync to insert sample orgs, entities, bridges, beacons &amp; logs into
                  Appwrite; live readings stream every 4s.
                </span>
              </div>
              <div className="cc-demo-roles">
                <button
                  type="button"
                  className="btn btn-sm btn-accent"
                  disabled={busyAction === "demo-sync"}
                  onClick={handleDemoSync}
                >
                  {busyAction === "demo-sync" ? "Syncing..." : "Demo Sync to Appwrite"}
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  disabled={busyAction === "demo-burst" || !overview.beacons.length}
                  onClick={() => handleDemoBurst(4)}
                >
                  {busyAction === "demo-burst" ? "Sending..." : "+ Push 4 Telemetry Rows"}
                </button>
              </div>
            </div>
          )}

          {needRefresh && (
            <div className="sw-banner">
              <span>A new version of monitorX is ready.</span>
              <button type="button" className="btn btn-sm btn-accent" onClick={onUpdateSW}>
                Reload &amp; Update
              </button>
            </div>
          )}

          {toast && (
            <div className="sw-banner" role="status">
              <span>{toast}</span>
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => setToast("")}>
                Dismiss
              </button>
            </div>
          )}

          {error && (
            <div className="error-banner">
              <span>{error}</span>
              <div className="photo-actions">
                {!config.sandboxMode && (
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    onClick={() => {
                      const next = { ...config, sandboxMode: true };
                      saveColdChainConfig(next);
                      setConfig(next);
                    }}
                  >
                    Switch to Sandbox
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  onClick={loadOverview}
                >
                  Retry
                </button>
              </div>
            </div>
          )}

          <div className="cc-welcome-row">
            <div>
              <p className="cc-eyebrow">India Telemetry · IST</p>
              <h1>
                {activeUser
                  ? `Welcome back, ${activeUser.name}`
                  : activeOrg
                    ? activeOrg.name
                    : "monitorX Fleet Overview"}
              </h1>
              <p className="subtitle">
                Monitor Beacons across pharmacies, vaccine depots, and cold storages.
              </p>
            </div>
            <div className="photo-actions">
              <button type="button" className="btn btn-ghost" onClick={handleRefresh}>
                {loading ? "Syncing..." : "Refresh"}
              </button>
              {canManageDevices && (
                <button
                  type="button"
                  className="btn btn-accent"
                  onClick={() => openRegisterModal(canManageEntities ? 1 : 2)}
                >
                  + Register Facility / Sensor
                </button>
              )}
            </div>
          </div>

          <section className="cc-hero-card">
            <div className="cc-hero-copy">
              <div className="cc-hero-kicker">BRIDGE + BEACON BLE TELEMETRY</div>
              <h2>Configurable temperature monitoring across every fridge, freezer &amp; warehouse.</h2>
              <p>
                Onboard organizations, register pharmacies or cold storages, pair Bridges, and
                export audit-ready IST temperature logs.
              </p>
              <div className="cc-hero-actions">
                {canManageDevices && (
                  <button
                    type="button"
                    className="cc-hero-btn"
                    onClick={() => openRegisterModal(canManageEntities ? 1 : 2)}
                  >
                    Onboard Site &amp; Beacons →
                  </button>
                )}
              </div>
            </div>
            <div className="cc-hero-art">
              <div className="cc-hero-disc" />
              <div className="cc-hero-hill" />
            </div>
            <div className="cc-hero-stamp">
              <span>CUSTOM °C</span>
              <span>INDIA</span>
              <span>READY</span>
            </div>
          </section>

          <section className="cc-kpi-grid">
            <div className="cc-kpi-card">
              <span className="cc-kpi-label">Organizations</span>
              <strong className="cc-kpi-value">{overview.orgs.length}</strong>
            </div>
            <div className="cc-kpi-card">
              <span className="cc-kpi-label">Entities (Sites)</span>
              <strong className="cc-kpi-value">{overview.entities.length}</strong>
            </div>
            <div className="cc-kpi-card">
              <span className="cc-kpi-label">Bridges · Beacons</span>
              <strong className="cc-kpi-value">
                {onlineMastersCount}/{overview.masters.length} · {overview.beacons.length}
              </strong>
            </div>
            <div className="cc-kpi-card">
              <span className="cc-kpi-label">Temp Excursions</span>
              <strong className={`cc-kpi-value ${excursionCount > 0 ? "alert" : "ok"}`}>
                {excursionCount}
              </strong>
            </div>
          </section>

          {tab === "monitor" && (
            <section className="card">
              <div className="panel-header">
                <div>
                  <h2>Live Beacon Zones</h2>
                  <span className="muted">
                    Real-time readings reported by Bridges in India (IST)
                  </span>
                </div>
                <div className="photo-actions">
                  {demoMode && (
                    <button
                      type="button"
                      className="btn btn-sm btn-accent"
                      disabled={busyAction === "demo-burst" || !overview.beacons.length}
                      onClick={() => handleDemoBurst(4)}
                    >
                      + Push 4 Telemetry Rows
                    </button>
                  )}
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
                    const isExcursion = state === "high" || state === "low";
                    const hasTemp =
                      beacon.last_temp_c !== null && beacon.last_temp_c !== undefined;

                    return (
                      <article
                        key={beacon.$id}
                        className={`cc-beacon-card ${isExcursion ? "excursion" : ""}`}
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
                              isExcursion
                                ? "pill-detected"
                                : state === "ok"
                                  ? "pill-live"
                                  : "pill-muted"
                            }`}
                          >
                            {state.toUpperCase()}
                          </span>
                        </div>

                        <div className={`cc-temp-big ${state}`}>
                          {hasTemp ? `${Number(beacon.last_temp_c).toFixed(2)} °C` : "-- °C"}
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
                              onClick={() => handleSimulatePing(beacon, false)}
                            >
                              Test Normal
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm btn-danger"
                              disabled={busyAction === `ping-${beacon.$id}`}
                              onClick={() => handleSimulatePing(beacon, true)}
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
          )}

          {tab === "register" && (() => {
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
                      Linked hierarchy: Organization → Entities → Bridges → Beacons (click any
                      item to filter)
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
                        const brgCount = overview.masters.filter(
                          (m) => m.entity_id === ent.$id
                        ).length;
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
                                  handleDeleteRecord("entities", ent.$id);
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
                        const bcnCount = overview.beacons.filter(
                          (b) => b.master_id === mst.$id
                        ).length;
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
                                {entityMap[mst.entity_id]?.name || mst.entity_id} · {bcnCount}{" "}
                                beacon{bcnCount === 1 ? "" : "s"} · User:{" "}
                                {linkedUser ? linkedUser.name : "Unassigned"}
                              </span>
                            </div>
                            {canManageDevices && (
                              <div
                                className="photo-actions"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <select
                                  aria-label={`Link Bridge ${mst.name} to User`}
                                  className="cc-inline-select"
                                  disabled={busyAction === `assign-brg-${mst.$id}`}
                                  value={mst.user_id || ""}
                                  onChange={(e) =>
                                    handleAssignBridgeUser(mst.$id, e.target.value)
                                  }
                                >
                                  <option value="">Unassigned</option>
                                  {(overview.users || [])
                                    .filter((u) => !mst.org_id || !u.org_id || u.org_id === mst.org_id)
                                    .map((u) => (
                                      <option key={u.$id} value={u.$id}>
                                        {u.name} ({USER_ROLES[u.role]?.label || u.role})
                                      </option>
                                    ))}
                                </select>
                                <button
                                  type="button"
                                  className="btn btn-sm btn-danger"
                                  onClick={() => handleDeleteRecord("masters", mst.$id)}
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
                                  onChange={(e) =>
                                    handleAssignBeaconUser(bcn.$id, e.target.value)
                                  }
                                >
                                  <option value="">Unassigned</option>
                                  {(overview.users || [])
                                    .filter((u) => !bcn.org_id || !u.org_id || u.org_id === bcn.org_id)
                                    .map((u) => (
                                      <option key={u.$id} value={u.$id}>
                                        {u.name} ({USER_ROLES[u.role]?.label || u.role})
                                      </option>
                                    ))}
                                </select>
                                <button
                                  type="button"
                                  className="btn btn-sm btn-danger"
                                  onClick={() => handleDeleteRecord("beacons", bcn.$id)}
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
          })()}

          {tab === "team" && canManageUsers && (
            <section className="card">
              <div className="panel-header">
                <div>
                  <h2>Team &amp; Role Access</h2>
                  <span className="muted">
                    Assign Org Admins (full org), Supervisors (entity-locked), or Users
                  </span>
                </div>
              </div>

              <form className="cc-steps-grid" onSubmit={handleCreateTeamUser}>
                <label className="field">
                  <span>Full Name *</span>
                  <input
                    type="text"
                    required
                    value={teamForm.name}
                    onChange={(e) => setTeamForm((p) => ({ ...p, name: e.target.value }))}
                    placeholder="e.g. Suresh Verma"
                  />
                </label>
                <label className="field">
                  <span>Email *</span>
                  <input
                    type="email"
                    required
                    value={teamForm.email}
                    onChange={(e) => setTeamForm((p) => ({ ...p, email: e.target.value }))}
                    placeholder="user@org.in"
                  />
                </label>
                <label className="field">
                  <span>Password (min 6 chars) *</span>
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={teamForm.password}
                    onChange={(e) => setTeamForm((p) => ({ ...p, password: e.target.value }))}
                    placeholder="••••••••"
                  />
                </label>

                <label className="field">
                  <span>Role *</span>
                  <select
                    value={isSupervisor ? "user" : teamForm.role}
                    disabled={isSupervisor}
                    onChange={(e) => setTeamForm((p) => ({ ...p, role: e.target.value }))}
                  >
                    {isDeveloper && <option value="developer">Developer (All Orgs)</option>}
                    {(isDeveloper || isAdmin) && (
                      <>
                        <option value="admin">Org Admin (All Entities in Org)</option>
                        <option value="supervisor">Supervisor (Single Entity)</option>
                      </>
                    )}
                    <option value="user">User (Monitor &amp; Logs)</option>
                  </select>
                </label>

                {isDeveloper && teamForm.role !== "developer" && (
                  <label className="field">
                    <span>Organization *</span>
                    <select
                      required
                      value={teamForm.org_id || config.activeOrgId || ""}
                      onChange={(e) =>
                        setTeamForm((p) => ({ ...p, org_id: e.target.value, entity_id: "" }))
                      }
                    >
                      <option value="">Select Organization...</option>
                      {overview.orgs.map((o) => (
                        <option key={o.$id} value={o.$id}>
                          {o.name}
                        </option>
                      ))}
                    </select>
                  </label>
                )}

                {!isSupervisor &&
                  (teamForm.role === "supervisor" || teamForm.role === "user") && (
                    <label className="field">
                      <span>
                        Linked Entity {teamForm.role === "supervisor" ? "*" : "(optional)"}
                      </span>
                      <select
                        required={teamForm.role === "supervisor"}
                        value={teamForm.entity_id}
                        onChange={(e) =>
                          setTeamForm((p) => ({ ...p, entity_id: e.target.value }))
                        }
                      >
                        <option value="">
                          {teamForm.role === "supervisor"
                            ? "Select Entity..."
                            : "All Entities in Org"}
                        </option>
                        {overview.entities
                          .filter((ent) => {
                            const selectedOrg =
                              overview.scoped_org_id || teamForm.org_id || config.activeOrgId;
                            return !selectedOrg || ent.org_id === selectedOrg;
                          })
                          .map((ent) => (
                            <option key={ent.$id} value={ent.$id}>
                              {ent.name} {ent.city ? `(${ent.city})` : ""}
                            </option>
                          ))}
                      </select>
                    </label>
                  )}

                <div className="field" style={{ justifyContent: "flex-end" }}>
                  <button
                    type="submit"
                    className="btn btn-accent"
                    disabled={busyAction === "team-user"}
                  >
                    {busyAction === "team-user" ? "Creating..." : "+ Add Team Member"}
                  </button>
                </div>
              </form>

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
                        <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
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
                            onClick={() => {
                              setResetPwUser(u);
                              setResetPwValue("");
                            }}
                          >
                            Reset PW
                          </button>
                        )}
                        {canDeleteThisUser && (
                          <button
                            type="button"
                            className="btn btn-sm btn-danger"
                            onClick={() => handleDeleteTeamUser(u.$id)}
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
          )}

          {tab === "orgs" && (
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
                <form className="cc-steps-grid" onSubmit={handleOrgSubmit}>
                  <label className="field">
                    <span>Organization Name *</span>
                    <input
                      type="text"
                      required
                      value={orgForm.name}
                      onChange={(e) => setOrgForm((p) => ({ ...p, name: e.target.value }))}
                      placeholder="e.g. MedPlus Karnataka"
                    />
                  </label>
                  <label className="field">
                    <span>Plan Tier</span>
                    <select
                      value={orgForm.plan_tier}
                      onChange={(e) =>
                        setOrgForm((p) => ({ ...p, plan_tier: e.target.value }))
                      }
                    >
                      {ORG_PLANS.map((pl) => (
                        <option key={pl.value} value={pl.value}>
                          {pl.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="field">
                    <span>Billing State</span>
                    <select
                      value={orgForm.billing_state}
                      onChange={(e) =>
                        setOrgForm((p) => ({ ...p, billing_state: e.target.value }))
                      }
                    >
                      {INDIAN_STATES.map((st) => (
                        <option key={st} value={st}>
                          {st}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="field">
                    <span>GSTIN (optional)</span>
                    <input
                      type="text"
                      maxLength={15}
                      value={orgForm.gstin}
                      onChange={(e) => setOrgForm((p) => ({ ...p, gstin: e.target.value }))}
                      placeholder="29ABCDE1234F1Z5"
                    />
                  </label>
                  <label className="field">
                    <span>Admin Email</span>
                    <input
                      type="email"
                      value={orgForm.contact_email}
                      onChange={(e) =>
                        setOrgForm((p) => ({ ...p, contact_email: e.target.value }))
                      }
                      placeholder="ops@company.in"
                    />
                  </label>
                  <div className="field" style={{ justifyContent: "flex-end" }}>
                    <button
                      type="submit"
                      className="btn btn-accent"
                      disabled={busyAction === "org"}
                    >
                      {busyAction === "org" ? "Creating..." : "Create Organization"}
                    </button>
                  </div>
                </form>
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
                        onClick={() => {
                          const nextCfg = { ...config, activeOrgId: org.$id };
                          saveColdChainConfig(nextCfg);
                          setConfig(nextCfg);
                          navigateTab("monitor");
                        }}
                      >
                        Open
                      </button>
                      {!overview.scoped_org_id && (
                        <button
                          type="button"
                          className="btn btn-sm btn-danger"
                          onClick={() =>
                            deleteColdChainRecord(config, "orgs", org.$id).then(loadOverview)
                          }
                        >
                          Remove
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {tab === "logs" && (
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
                    onClick={handleExportCsv}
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
                            {beaconMap[log.beacon_id]?.name ||
                              log.mac_address ||
                              log.beacon_id}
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
                            <span
                              className={`pill ${
                                log.in_range ? "pill-live" : "pill-detected"
                              }`}
                            >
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
          )}

          {tab === "analytics" && (() => {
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
            const yMin = chartTemps.length
              ? Math.min(safeMin, ...chartTemps) - 1.5
              : safeMin - 2;
            const yMax = chartTemps.length
              ? Math.max(safeMax, ...chartTemps) + 1.5
              : safeMax + 2;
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
                        Turn on Demo Mode or click Test Normal / Test Excursion on a Beacon.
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
          })()}

          {tab === "hardware" && (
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
GET ${config.backendUrl.replace(/\/+$/, "")}/coldchain/bridge/config?device_uid=YOUR_BRIDGE_UID
Header: x-device-secret: YOUR_BRIDGE_SECRET

2. Push Beacon temperature readings (decoded or raw_hex):
POST ${config.backendUrl.replace(/\/+$/, "")}/coldchain/telemetry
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
          )}
        </main>
      </div>

      {registerModalOpen && (
        <div className="modal-backdrop" onClick={() => setRegisterModalOpen(false)}>
          <div className="modal-card cc-modal-wide" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header panel-header">
              <div>
                <h2>Register Fleet</h2>
                <p className="modal-subtitle">
                  Step {registerStep} of 3 ·{" "}
                  {registerStep === 1
                    ? "Entity (Pharmacy / Cold Storage)"
                    : registerStep === 2
                      ? "Bridge (BLE Scanner Gateway)"
                      : "Beacon (Temperature Sensor)"}
                </p>
              </div>
              <button
                className="btn btn-sm btn-ghost"
                type="button"
                onClick={() => setRegisterModalOpen(false)}
              >
                Close
              </button>
            </div>

            <div className="modal-body">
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
                  <form className="cc-form" onSubmit={handleEntitySubmit}>
                    {!overview.scoped_org_id && overview.orgs.length > 0 && (
                      <label className="field">
                        <span>Organization *</span>
                        <select
                          required
                          value={entityForm.org_id || config.activeOrgId || overview.orgs[0]?.$id || ""}
                          onChange={(e) =>
                            setEntityForm((p) => ({ ...p, org_id: e.target.value }))
                          }
                        >
                          <option value="">Select Organization...</option>
                          {overview.orgs.map((org) => (
                            <option key={org.$id} value={org.$id}>
                              {org.name}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                    <label className="field">
                      <span>Entity Name *</span>
                      <input
                        type="text"
                        required
                        value={entityForm.name}
                        onChange={(e) =>
                          setEntityForm((p) => ({ ...p, name: e.target.value }))
                        }
                        placeholder="e.g. Sri Sai Medicos Indiranagar"
                      />
                    </label>
                    <label className="field">
                      <span>Entity Type *</span>
                      <select
                        value={entityForm.entity_type}
                        onChange={(e) =>
                          setEntityForm((p) => ({ ...p, entity_type: e.target.value }))
                        }
                      >
                        {ENTITY_TYPES.map((t) => (
                          <option key={t.value} value={t.value}>
                            {t.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <div className="field-row">
                      <label className="field">
                        <span>City</span>
                        <input
                          type="text"
                          value={entityForm.city}
                          onChange={(e) =>
                            setEntityForm((p) => ({ ...p, city: e.target.value }))
                          }
                          placeholder="Bengaluru"
                        />
                      </label>
                      <label className="field">
                        <span>Pincode</span>
                        <input
                          type="text"
                          maxLength={6}
                          value={entityForm.pincode}
                          onChange={(e) =>
                            setEntityForm((p) => ({ ...p, pincode: e.target.value }))
                          }
                          placeholder="560038"
                        />
                      </label>
                    </div>
                    <label className="field">
                      <span>State</span>
                      <select
                        value={entityForm.state}
                        onChange={(e) =>
                          setEntityForm((p) => ({ ...p, state: e.target.value }))
                        }
                      >
                        {INDIAN_STATES.map((st) => (
                          <option key={st} value={st}>
                            {st}
                          </option>
                        ))}
                      </select>
                    </label>
                    <div className="field-row">
                      <label className="field">
                        <span>Contact Name</span>
                        <input
                          type="text"
                          value={entityForm.contact_name}
                          onChange={(e) =>
                            setEntityForm((p) => ({ ...p, contact_name: e.target.value }))
                          }
                          placeholder="Ramesh Kumar"
                        />
                      </label>
                      <label className="field">
                        <span>Phone (+91)</span>
                        <input
                          type="tel"
                          value={entityForm.contact_phone}
                          onChange={(e) =>
                            setEntityForm((p) => ({ ...p, contact_phone: e.target.value }))
                          }
                          placeholder="+91 9876543210"
                        />
                      </label>
                    </div>
                    <label className="field">
                      <span>Drug License / FSSAI No. (optional)</span>
                      <input
                        type="text"
                        value={entityForm.license_number}
                        onChange={(e) =>
                          setEntityForm((p) => ({ ...p, license_number: e.target.value }))
                        }
                        placeholder="KA-B2-20B-123456"
                      />
                    </label>
                    <div className="cc-flow-actions">
                      <button
                        type="button"
                        className="btn btn-ghost"
                        onClick={() => setRegisterModalOpen(false)}
                      >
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
                  </form>
                )}

                {registerStep === 2 && (
                  <form className="cc-form" onSubmit={handleMasterSubmit}>
                    <label className="field">
                      <span>Parent Entity *</span>
                      <select
                        required
                        value={masterForm.entity_id}
                        onChange={(e) =>
                          setMasterForm((p) => ({ ...p, entity_id: e.target.value }))
                        }
                      >
                        <option value="">Select an entity...</option>
                        {overview.entities.map((ent) => (
                          <option key={ent.$id} value={ent.$id}>
                            {ent.name} {ent.city ? `(${ent.city})` : ""}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="field">
                      <span>Link to User (optional)</span>
                      <select
                        value={masterForm.user_id}
                        onChange={(e) =>
                          setMasterForm((p) => ({ ...p, user_id: e.target.value }))
                        }
                      >
                        <option value="">Unassigned</option>
                        {(overview.users || []).map((u) => (
                          <option key={u.$id} value={u.$id}>
                            {u.name} ({USER_ROLES[u.role]?.label || u.role})
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="field">
                      <span>Bridge Name *</span>
                      <input
                        type="text"
                        required
                        value={masterForm.name}
                        onChange={(e) =>
                          setMasterForm((p) => ({ ...p, name: e.target.value }))
                        }
                        placeholder="e.g. Main Chiller Bridge"
                      />
                    </label>
                    <label className="field">
                      <span>Bridge UID / MAC (blank = auto)</span>
                      <input
                        type="text"
                        value={masterForm.device_uid}
                        onChange={(e) =>
                          setMasterForm((p) => ({ ...p, device_uid: e.target.value }))
                        }
                        placeholder="BRG-AABBCC1122"
                      />
                    </label>
                    <div className="field-row">
                      <label className="field">
                        <span>Bridge Tier</span>
                        <select
                          value={masterForm.hardware_type}
                          onChange={(e) =>
                            setMasterForm((p) => ({ ...p, hardware_type: e.target.value }))
                          }
                        >
                          <option value="bridge">Standard Bridge</option>
                          <option value="bridge-pro">Pro Bridge</option>
                        </select>
                      </label>
                      <label className="field">
                        <span>Scan Interval</span>
                        <select
                          value={masterForm.scan_interval_sec}
                          onChange={(e) =>
                            setMasterForm((p) => ({
                              ...p,
                              scan_interval_sec: Number(e.target.value)
                            }))
                          }
                        >
                          <option value={30}>30 sec</option>
                          <option value={60}>60 sec</option>
                          <option value={120}>2 min</option>
                          <option value={300}>5 min</option>
                        </select>
                      </label>
                    </div>
                    {latestMasterCreds && (
                      <div className="cc-code-box">
                        {`bridge_uid: ${latestMasterCreds.device_uid}
device_secret: ${latestMasterCreds.device_secret}
config_url: ${config.backendUrl.replace(/\/+$/, "")}/coldchain/bridge/config?device_uid=${latestMasterCreds.device_uid}`}
                      </div>
                    )}
                    <div className="cc-flow-actions">
                      <button
                        type="button"
                        className="btn btn-ghost"
                        onClick={() =>
                          canManageEntities ? setRegisterStep(1) : setRegisterModalOpen(false)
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
                  </form>
                )}

                {registerStep === 3 && (
                  <form className="cc-form" onSubmit={handleBeaconSubmit}>
                    {latestMasterCreds && (
                      <div className="cc-code-box">
                        {`Bridge Ready — ${latestMasterCreds.name} (${latestMasterCreds.device_uid})
device_secret: ${latestMasterCreds.device_secret}
config_url: ${config.backendUrl.replace(/\/+$/, "")}/coldchain/bridge/config?device_uid=${latestMasterCreds.device_uid}`}
                      </div>
                    )}
                    <label className="field">
                      <span>Assigned Bridge *</span>
                      <select
                        required
                        value={beaconForm.master_id}
                        onChange={(e) =>
                          setBeaconForm((p) => ({ ...p, master_id: e.target.value }))
                        }
                      >
                        <option value="">Select a Bridge...</option>
                        {overview.masters.map((mst) => {
                          const ent = entityMap[mst.entity_id];
                          return (
                            <option key={mst.$id} value={mst.$id}>
                              {mst.name} ({mst.device_uid}) {ent ? `— ${ent.name}` : ""}
                            </option>
                          );
                        })}
                      </select>
                    </label>
                    <label className="field">
                      <span>Link to User (optional, defaults to Bridge user)</span>
                      <select
                        value={beaconForm.user_id}
                        onChange={(e) =>
                          setBeaconForm((p) => ({ ...p, user_id: e.target.value }))
                        }
                      >
                        <option value="">Inherit from Bridge / Unassigned</option>
                        {(overview.users || []).map((u) => (
                          <option key={u.$id} value={u.$id}>
                            {u.name} ({USER_ROLES[u.role]?.label || u.role})
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="field">
                      <span>Beacon Label *</span>
                      <input
                        type="text"
                        required
                        value={beaconForm.name}
                        onChange={(e) =>
                          setBeaconForm((p) => ({ ...p, name: e.target.value }))
                        }
                        placeholder="e.g. Insulin Fridge #1"
                      />
                    </label>
                    <label className="field">
                      <span>Beacon BLE MAC *</span>
                      <input
                        type="text"
                        required
                        value={beaconForm.mac_address}
                        onChange={(e) =>
                          setBeaconForm((p) => ({ ...p, mac_address: e.target.value }))
                        }
                        placeholder="A4:C1:38:11:22:33"
                      />
                    </label>
                    <div className="field">
                      <span>monitorX Range Presets</span>
                      <div className="cc-preset-row">
                        {TEMP_PRESETS.map((preset) => (
                          <button
                            key={preset.id}
                            type="button"
                            className={`cc-preset-btn ${
                              beaconForm.presetId === preset.id ? "active" : ""
                            }`}
                            onClick={() =>
                              setBeaconForm((p) => ({
                                ...p,
                                presetId: preset.id,
                                zone_name: preset.zone,
                                min_temp_c: preset.min,
                                max_temp_c: preset.max
                              }))
                            }
                          >
                            {preset.label}
                          </button>
                        ))}
                      </div>
                    </div>
                    <label className="field">
                      <span>Zone Name</span>
                      <input
                        type="text"
                        value={beaconForm.zone_name}
                        onChange={(e) =>
                          setBeaconForm((p) => ({ ...p, zone_name: e.target.value }))
                        }
                      />
                    </label>
                    <div className="field-row">
                      <label className="field">
                        <span>Min °C</span>
                        <input
                          type="number"
                          step="0.5"
                          required
                          value={beaconForm.min_temp_c}
                          onChange={(e) =>
                            setBeaconForm((p) => ({
                              ...p,
                              presetId: "custom",
                              min_temp_c: e.target.value
                            }))
                          }
                        />
                      </label>
                      <label className="field">
                        <span>Max °C</span>
                        <input
                          type="number"
                          step="0.5"
                          required
                          value={beaconForm.max_temp_c}
                          onChange={(e) =>
                            setBeaconForm((p) => ({
                              ...p,
                              presetId: "custom",
                              max_temp_c: e.target.value
                            }))
                          }
                        />
                      </label>
                    </div>
                    <div className="cc-flow-actions">
                      <button
                        type="button"
                        className="btn btn-ghost"
                        onClick={() => setRegisterStep(2)}
                      >
                        ← Back
                      </button>
                      <div className="cc-flow-actions-right">
                        <button
                          type="button"
                          className="btn btn-ghost"
                          onClick={() => {
                            setRegisterModalOpen(false);
                            navigateTab("monitor");
                          }}
                        >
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
                  </form>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {authModalOpen && (
        <div className="modal-backdrop" onClick={() => setAuthModalOpen(false)}>
          <form
            className="modal-card"
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleAuthSubmit}
          >
            <div className="modal-header panel-header">
              <div>
                <h2>{authMode === "login" ? "Sign In" : "Create Account"}</h2>
                <p className="modal-subtitle">
                  Access your monitorX organization dashboard
                </p>
              </div>
              <button
                className="btn btn-sm btn-ghost"
                type="button"
                onClick={() => setAuthModalOpen(false)}
              >
                Close
              </button>
            </div>
            <div className="modal-body">
              <div className="cc-auth-tabs">
                <button
                  type="button"
                  className={`cc-auth-tab ${authMode === "login" ? "active" : ""}`}
                  onClick={() => setAuthMode("login")}
                >
                  Sign In
                </button>
                <button
                  type="button"
                  className={`cc-auth-tab ${authMode === "register" ? "active" : ""}`}
                  onClick={() => setAuthMode("register")}
                >
                  Register Account
                </button>
              </div>

              {authMode === "register" && (
                <>
                  <label className="field">
                    <span>Full Name *</span>
                    <input
                      type="text"
                      required
                      value={authForm.name}
                      onChange={(e) => setAuthForm((p) => ({ ...p, name: e.target.value }))}
                      placeholder="e.g. Siddartha S."
                    />
                  </label>
                  <label className="field">
                    <span>Phone (+91)</span>
                    <input
                      type="tel"
                      value={authForm.phone}
                      onChange={(e) => setAuthForm((p) => ({ ...p, phone: e.target.value }))}
                      placeholder="+91 9876543210"
                    />
                  </label>
                </>
              )}

              <label className="field">
                <span>Work Email *</span>
                <input
                  type="email"
                  required
                  value={authForm.email}
                  onChange={(e) => setAuthForm((p) => ({ ...p, email: e.target.value }))}
                  placeholder="name@pharmacy.in"
                />
              </label>

              <label className="field">
                <span>Password * {authMode === "register" ? "(min 6 chars)" : ""}</span>
                <input
                  type="password"
                  required
                  minLength={authMode === "register" ? 6 : undefined}
                  value={authForm.password}
                  onChange={(e) => setAuthForm((p) => ({ ...p, password: e.target.value }))}
                  placeholder="••••••••"
                />
              </label>

              {authMode === "register" && (
                <>
                  <label className="field">
                    <span>Organization Name (optional — creates tenant)</span>
                    <input
                      type="text"
                      value={authForm.org_name}
                      onChange={(e) =>
                        setAuthForm((p) => ({ ...p, org_name: e.target.value }))
                      }
                      placeholder="e.g. Apollo Healthcare South"
                    />
                  </label>
                  {authForm.org_name.trim() && (
                    <div className="field-row">
                      <label className="field">
                        <span>Plan</span>
                        <select
                          value={authForm.plan_tier}
                          onChange={(e) =>
                            setAuthForm((p) => ({ ...p, plan_tier: e.target.value }))
                          }
                        >
                          {ORG_PLANS.map((pl) => (
                            <option key={pl.value} value={pl.value}>
                              {pl.label}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="field">
                        <span>State</span>
                        <select
                          value={authForm.billing_state}
                          onChange={(e) =>
                            setAuthForm((p) => ({ ...p, billing_state: e.target.value }))
                          }
                        >
                          {INDIAN_STATES.map((st) => (
                            <option key={st} value={st}>
                              {st}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>
                  )}
                </>
              )}
            </div>
            <div className="modal-actions">
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => setAuthModalOpen(false)}
              >
                Cancel
              </button>
              <button
                type="submit"
                className="btn btn-accent"
                disabled={busyAction === "auth"}
              >
                {busyAction === "auth"
                  ? "Please wait..."
                  : authMode === "login"
                    ? "Sign In"
                    : "Create Account"}
              </button>
            </div>
          </form>
        </div>
      )}

      {accountModalOpen && activeUser && (
        <div className="modal-backdrop" onClick={() => setAccountModalOpen(false)}>
          <div className="modal-card cc-modal-wide" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header panel-header">
              <div>
                <h2>Account &amp; Linked Hardware</h2>
                <p className="modal-subtitle">
                  {activeUser.email} ·{" "}
                  {USER_ROLES[effectiveRole]?.label || effectiveRole}
                  {activeOrg ? ` · ${activeOrg.name}` : ""}
                  {activeEntity ? ` · ${activeEntity.name}` : ""}
                </p>
              </div>
              <button
                className="btn btn-sm btn-ghost"
                type="button"
                onClick={() => setAccountModalOpen(false)}
              >
                Close
              </button>
            </div>
            <div className="modal-body">
              <div className="cc-dev-callout">
                <strong>Linked Hardware Summary</strong>
                <span>
                  Bridges assigned to you:{" "}
                  <strong>
                    {overview.masters.filter((m) => m.user_id === activeUser.$id).length}
                  </strong>{" "}
                  · Beacons assigned to you:{" "}
                  <strong>
                    {overview.beacons.filter((b) => b.user_id === activeUser.$id).length}
                  </strong>
                </span>
              </div>

              <form className="cc-form" onSubmit={handleProfileSave}>
                <strong style={{ fontSize: "0.86rem" }}>Profile Details</strong>
                <div className="field-row">
                  <label className="field">
                    <span>Full Name *</span>
                    <input
                      type="text"
                      required
                      value={profileForm.name}
                      onChange={(e) =>
                        setProfileForm((p) => ({ ...p, name: e.target.value }))
                      }
                    />
                  </label>
                  <label className="field">
                    <span>Phone (+91)</span>
                    <input
                      type="tel"
                      value={profileForm.phone}
                      onChange={(e) =>
                        setProfileForm((p) => ({ ...p, phone: e.target.value }))
                      }
                    />
                  </label>
                </div>
                <button
                  type="submit"
                  className="btn btn-sm btn-accent"
                  disabled={busyAction === "profile"}
                >
                  {busyAction === "profile" ? "Saving..." : "Update Profile"}
                </button>
              </form>

              <form
                className="cc-form"
                style={{ paddingTop: "10px", borderTop: "1px solid var(--border-subtle)" }}
                onSubmit={handlePasswordChange}
              >
                <strong style={{ fontSize: "0.86rem" }}>Change Password</strong>
                <label className="field">
                  <span>Current Password *</span>
                  <input
                    type="password"
                    required
                    value={pwForm.current_password}
                    onChange={(e) =>
                      setPwForm((p) => ({ ...p, current_password: e.target.value }))
                    }
                  />
                </label>
                <div className="field-row">
                  <label className="field">
                    <span>New Password (min 6 chars) *</span>
                    <input
                      type="password"
                      required
                      minLength={6}
                      value={pwForm.new_password}
                      onChange={(e) =>
                        setPwForm((p) => ({ ...p, new_password: e.target.value }))
                      }
                    />
                  </label>
                  <label className="field">
                    <span>Confirm New Password *</span>
                    <input
                      type="password"
                      required
                      minLength={6}
                      value={pwForm.confirm_password}
                      onChange={(e) =>
                        setPwForm((p) => ({ ...p, confirm_password: e.target.value }))
                      }
                    />
                  </label>
                </div>
                <div className="cc-flow-actions">
                  <button
                    type="button"
                    className="btn btn-sm btn-danger"
                    onClick={() => {
                      setAccountModalOpen(false);
                      handleSignOut();
                    }}
                  >
                    Sign Out
                  </button>
                  <button
                    type="submit"
                    className="btn btn-sm btn-accent"
                    disabled={busyAction === "password"}
                  >
                    {busyAction === "password" ? "Updating..." : "Update Password"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {resetPwUser && (
        <div className="modal-backdrop" onClick={() => setResetPwUser(null)}>
          <form
            className="modal-card"
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleResetUserPassword}
          >
            <div className="modal-header panel-header">
              <div>
                <h2>Reset Password</h2>
                <p className="modal-subtitle">
                  Set a new password for {resetPwUser.name} ({resetPwUser.email})
                </p>
              </div>
              <button
                className="btn btn-sm btn-ghost"
                type="button"
                onClick={() => setResetPwUser(null)}
              >
                Close
              </button>
            </div>
            <div className="modal-body">
              <label className="field">
                <span>New Password (min 6 chars) *</span>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={resetPwValue}
                  onChange={(e) => setResetPwValue(e.target.value)}
                  placeholder="••••••••"
                />
              </label>
            </div>
            <div className="modal-actions">
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => setResetPwUser(null)}
              >
                Cancel
              </button>
              <button
                type="submit"
                className="btn btn-accent"
                disabled={busyAction === "reset-pw"}
              >
                {busyAction === "reset-pw" ? "Saving..." : "Save Password"}
              </button>
            </div>
          </form>
        </div>
      )}

      {settingsModal}
    </div>
  );
}

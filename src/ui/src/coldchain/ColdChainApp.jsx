import { deleteColdChainRecord, saveColdChainConfig } from "../utils/coldChainApi";
import {
  AccountModal,
  AnalyticsTab,
  AuthModal,
  BackendSettingsModal,
  FleetDirectoryTab,
  HardwareGuideTab,
  LiveMonitorTab,
  LoginView,
  LogsTab,
  OrgsTab,
  RegisterFleetModal,
  ResetPasswordModal,
  SidebarNav,
  TeamTab,
  TopBar
} from "./components";
import useThermaRexStore from "./hooks/useThermaRexStore";
import "./coldchain.css";

export default function ColdChainApp({
  needRefresh,
  onUpdateSW,
  onSwitchUi,
  themePref = "system",
  onThemeChange
}) {
  const store = useThermaRexStore();

  const settingsModal = (
    <BackendSettingsModal
      open={store.settingsOpen}
      onClose={() => store.setSettingsOpen(false)}
      cfgDraft={store.cfgDraft}
      setCfgDraft={store.setCfgDraft}
      onSave={store.saveSettings}
      onToast={store.setToast}
      onError={store.setError}
    />
  );

  if (!store.activeUser) {
    return (
      <LoginView
        authStatus={store.authStatus}
        authMode={store.authMode}
        setAuthMode={store.setAuthMode}
        authForm={store.authForm}
        setAuthForm={store.setAuthForm}
        onSubmit={store.handleAuthSubmit}
        busyAction={store.busyAction}
        error={store.error}
        config={store.config}
        onOpenSettings={store.openBackendSettings}
        onSwitchUi={onSwitchUi}
        themePref={themePref}
        onThemeChange={onThemeChange}
        settingsModal={settingsModal}
      />
    );
  }

  return (
    <div className={`cc-layout ${store.sidebarCollapsed ? "collapsed" : ""}`}>
      <SidebarNav
        sidebarRef={store.sidebarRef}
        sidebarCollapsed={store.sidebarCollapsed}
        setSidebarCollapsed={store.setSidebarCollapsed}
        mobileMenuOpen={store.mobileMenuOpen}
        setMobileMenuOpen={store.setMobileMenuOpen}
        tab={store.tab}
        navigateTab={store.navigateTab}
        visibleNavItems={store.visibleNavItems}
        overview={store.overview}
        visibleBeacons={store.visibleBeacons}
        visibleLogs={store.visibleLogs}
        excursionCount={store.excursionCount}
        activeUser={store.activeUser}
        effectiveRole={store.effectiveRole}
        isDeveloper={store.isDeveloper}
        isSupervisor={store.isSupervisor}
        activeOrg={store.activeOrg}
        activeEntity={store.activeEntity}
        config={store.config}
        openAccountModal={store.openAccountModal}
        openAuthModal={() => store.setAuthModalOpen(true)}
        openBackendSettings={store.openBackendSettings}
        onSwitchUi={onSwitchUi}
        onSignOut={store.handleSignOut}
      />

      <div className="cc-main-area">
        <TopBar
          onOpenMobileMenu={() => store.setMobileMenuOpen(true)}
          activeNavLabel={store.activeNavLabel}
          isDeveloper={store.isDeveloper}
          overview={store.overview}
          config={store.config}
          onSelectOrg={store.handleSelectOrg}
          effectiveRole={store.effectiveRole}
          themePref={themePref}
          onThemeChange={onThemeChange}
          error={store.error}
        />

        <main className="cc-content">
          {needRefresh && (
            <div className="sw-banner">
              <span>A new version of ThermaRex is ready.</span>
              <button type="button" className="btn btn-sm btn-accent" onClick={onUpdateSW}>
                Reload &amp; Update
              </button>
            </div>
          )}

          {store.toast && (
            <div className="sw-banner" role="status">
              <span>{store.toast}</span>
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={() => store.setToast("")}
              >
                Dismiss
              </button>
            </div>
          )}

          {store.error && (
            <div className="error-banner">
              <span>{store.error}</span>
              <div className="photo-actions">
                {!store.config.sandboxMode && (
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    onClick={() => {
                      const next = { ...store.config, sandboxMode: true };
                      saveColdChainConfig(next);
                      store.setConfig(next);
                    }}
                  >
                    Switch to Sandbox
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  onClick={store.loadOverview}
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
                {store.activeUser
                  ? `Welcome back, ${store.activeUser.name}`
                  : store.activeOrg
                    ? store.activeOrg.name
                    : "ThermaRex Fleet Overview"}
              </h1>
              <p className="subtitle">
                Monitor Beacons across pharmacies, vaccine depots, and cold storages.
              </p>
            </div>
            <div className="photo-actions">
              <button type="button" className="btn btn-ghost" onClick={store.loadOverview}>
                {store.loading ? "Syncing..." : "Refresh"}
              </button>
              {store.canManageDevices && (
                <button
                  type="button"
                  className="btn btn-accent"
                  onClick={() =>
                    store.openRegisterModal(store.canManageEntities ? 1 : 2)
                  }
                >
                  + Register Facility / Sensor
                </button>
              )}
            </div>
          </div>

          <section className="cc-hero-card">
            <div className="cc-hero-copy">
              <div className="cc-hero-kicker">BRIDGE + BEACON BLE TELEMETRY</div>
              <h2>
                Configurable temperature monitoring across every fridge, freezer &amp;
                warehouse.
              </h2>
              <p>
                Onboard organizations, register pharmacies or cold storages, pair Bridges,
                and export audit-ready IST temperature logs.
              </p>
              <div className="cc-hero-actions">
                {store.canManageDevices && (
                  <button
                    type="button"
                    className="cc-hero-btn"
                    onClick={() =>
                      store.openRegisterModal(store.canManageEntities ? 1 : 2)
                    }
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
              <strong className="cc-kpi-value">{store.overview.orgs.length}</strong>
            </div>
            <div className="cc-kpi-card">
              <span className="cc-kpi-label">Entities (Sites)</span>
              <strong className="cc-kpi-value">{store.overview.entities.length}</strong>
            </div>
            <div className="cc-kpi-card">
              <span className="cc-kpi-label">Bridges · Beacons</span>
              <strong className="cc-kpi-value">
                {store.onlineMastersCount}/{store.overview.masters.length} ·{" "}
                {store.overview.beacons.length}
              </strong>
            </div>
            <div className="cc-kpi-card">
              <span className="cc-kpi-label">Temp Excursions</span>
              <strong
                className={`cc-kpi-value ${store.excursionCount > 0 ? "alert" : "ok"}`}
              >
                {store.excursionCount}
              </strong>
            </div>
          </section>

          {store.tab === "monitor" && (
            <LiveMonitorTab
              overview={store.overview}
              visibleBeacons={store.visibleBeacons}
              selectedEntityId={store.selectedEntityId}
              setSelectedEntityId={store.setSelectedEntityId}
              selectedUserId={store.selectedUserId}
              setSelectedUserId={store.setSelectedUserId}
              canManageUsers={store.canManageUsers}
              effectiveRole={store.effectiveRole}
              entityMap={store.entityMap}
              masterMap={store.masterMap}
              userMap={store.userMap}
              canTriggerTelemetry={store.canTriggerTelemetry}
              busyAction={store.busyAction}
              onSimulatePing={store.handleSimulatePing}
            />
          )}

          {store.tab === "register" && (
            <FleetDirectoryTab
              overview={store.overview}
              activeOrg={store.activeOrg}
              dirEntityId={store.dirEntityId}
              setDirEntityId={store.setDirEntityId}
              dirBridgeId={store.dirBridgeId}
              setDirBridgeId={store.setDirBridgeId}
              orgMap={store.orgMap}
              entityMap={store.entityMap}
              masterMap={store.masterMap}
              userMap={store.userMap}
              canManageEntities={store.canManageEntities}
              canManageDevices={store.canManageDevices}
              busyAction={store.busyAction}
              openRegisterModal={store.openRegisterModal}
              onAssignBridgeUser={store.handleAssignBridgeUser}
              onAssignBeaconUser={store.handleAssignBeaconUser}
              onDeleteRecord={store.handleDeleteRecord}
            />
          )}

          {store.tab === "team" && store.canManageUsers && (
            <TeamTab
              overview={store.overview}
              config={store.config}
              activeUser={store.activeUser}
              isDeveloper={store.isDeveloper}
              isAdmin={store.isAdmin}
              isSupervisor={store.isSupervisor}
              orgMap={store.orgMap}
              entityMap={store.entityMap}
              teamForm={store.teamForm}
              setTeamForm={store.setTeamForm}
              busyAction={store.busyAction}
              onCreateTeamUser={store.handleCreateTeamUser}
              onDeleteTeamUser={store.handleDeleteTeamUser}
              onOpenResetPassword={(u) => {
                store.setResetPwUser(u);
                store.setResetPwForm({ new_password: "" });
              }}
            />
          )}

          {store.tab === "orgs" && (
            <OrgsTab
              overview={store.overview}
              orgForm={store.orgForm}
              setOrgForm={store.setOrgForm}
              busyAction={store.busyAction}
              latestOrgCreds={store.latestOrgCreds}
              onOrgSubmit={store.handleOrgSubmit}
              onOpenOrg={(orgId) => {
                const nextCfg = { ...store.config, activeOrgId: orgId };
                saveColdChainConfig(nextCfg);
                store.setConfig(nextCfg);
                store.navigateTab("monitor");
              }}
              onDeleteOrg={(orgId) =>
                deleteColdChainRecord(store.config, "orgs", orgId).then(
                  store.loadOverview
                )
              }
            />
          )}

          {store.tab === "logs" && (
            <LogsTab
              visibleLogs={store.visibleLogs}
              entityMap={store.entityMap}
              masterMap={store.masterMap}
              beaconMap={store.beaconMap}
              onExportCsv={store.handleExportCsv}
            />
          )}

          {store.tab === "analytics" && (
            <AnalyticsTab
              visibleLogs={store.visibleLogs}
              visibleBeacons={store.visibleBeacons}
              entityMap={store.entityMap}
              analyticsBeaconId={store.analyticsBeaconId}
              setAnalyticsBeaconId={store.setAnalyticsBeaconId}
            />
          )}

          {store.tab === "hardware" && (
            <HardwareGuideTab backendUrl={store.config.backendUrl} />
          )}
        </main>
      </div>

      <RegisterFleetModal
        open={store.registerModalOpen}
        onClose={() => store.setRegisterModalOpen(false)}
        registerStep={store.registerStep}
        setRegisterStep={store.setRegisterStep}
        registerCreatingOrg={store.registerCreatingOrg}
        setRegisterCreatingOrg={store.setRegisterCreatingOrg}
        canManageOrgs={store.canManageOrgs}
        canManageEntities={store.canManageEntities}
        overview={store.overview}
        entityMap={store.entityMap}
        config={store.config}
        orgForm={store.orgForm}
        setOrgForm={store.setOrgForm}
        entityForm={store.entityForm}
        setEntityForm={store.setEntityForm}
        masterForm={store.masterForm}
        setMasterForm={store.setMasterForm}
        beaconForm={store.beaconForm}
        setBeaconForm={store.setBeaconForm}
        latestMasterCreds={store.latestMasterCreds}
        busyAction={store.busyAction}
        onInlineOrgCreate={store.handleInlineOrgCreate}
        onEntitySubmit={store.handleEntitySubmit}
        onMasterSubmit={store.handleMasterSubmit}
        onBeaconSubmit={store.handleBeaconSubmit}
        onViewLive={() => {
          store.setRegisterModalOpen(false);
          store.navigateTab("monitor");
        }}
      />

      <AuthModal
        open={store.authModalOpen}
        onClose={() => store.setAuthModalOpen(false)}
        authMode={store.authMode}
        setAuthMode={store.setAuthMode}
        authForm={store.authForm}
        setAuthForm={store.setAuthForm}
        onSubmit={store.handleAuthSubmit}
        busyAction={store.busyAction}
      />

      <AccountModal
        open={store.accountModalOpen}
        onClose={() => store.setAccountModalOpen(false)}
        activeUser={store.activeUser}
        effectiveRole={store.effectiveRole}
        activeOrg={store.activeOrg}
        activeEntity={store.activeEntity}
        overview={store.overview}
        profileForm={store.profileForm}
        setProfileForm={store.setProfileForm}
        pwForm={store.pwForm}
        setPwForm={store.setPwForm}
        busyAction={store.busyAction}
        onProfileSave={store.handleProfileSave}
        onPasswordChange={store.handlePasswordChange}
        onSignOut={store.handleSignOut}
      />

      <ResetPasswordModal
        user={store.resetPwUser}
        onClose={() => store.setResetPwUser(null)}
        values={store.resetPwForm}
        onChange={store.setResetPwForm}
        onSubmit={store.handleResetUserPassword}
        busyAction={store.busyAction}
      />

      {settingsModal}
    </div>
  );
}

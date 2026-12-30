import { BrandLogo } from "../../components/common";
import { setUiModeFlag } from "../../config/featureFlags";
import { USER_ROLES } from "../../utils/coldChainApi";

function getInitials(name, fallback = "TR") {
  const parts = String(name || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (!parts.length) return fallback;
  return (parts[0][0] + (parts[1]?.[0] || "")).toUpperCase();
}

export default function SidebarNav({
  sidebarRef,
  sidebarCollapsed,
  setSidebarCollapsed,
  mobileMenuOpen,
  setMobileMenuOpen,
  tab,
  navigateTab,
  visibleNavItems,
  overview,
  visibleBeacons,
  visibleLogs,
  excursionCount,
  activeUser,
  effectiveRole,
  isDeveloper,
  isSupervisor,
  activeOrg,
  activeEntity,
  config,
  openAccountModal,
  openAuthModal,
  openBackendSettings,
  onSwitchUi,
  onSignOut
}) {
  return (
    <>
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
          <BrandLogo
            asButton
            hideTextOnCollapse
            onClick={() => navigateTab("monitor")}
          />
        </div>

        <button
          type="button"
          className="cc-profile-switch"
          title={
            activeUser
              ? `${activeUser.name} (${USER_ROLES[effectiveRole]?.label || effectiveRole}) — Account & Security`
              : "Sign In"
          }
          onClick={() => {
            setMobileMenuOpen(false);
            if (!activeUser) {
              openAuthModal();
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
                    : USER_ROLES[effectiveRole]?.label || "ThermaRex"}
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
              Configure per-Beacon Min/Max °C limits and export IST audit CSV logs across
              India.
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
              onClick={openBackendSettings}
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
              {config.sandboxMode ? "Sandbox Mode" : "Appwrite India"}
            </span>
            {activeUser ? (
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                title="Sign Out"
                onClick={onSignOut}
              >
                {sidebarCollapsed ? "⎋" : "Sign Out"}
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-sm btn-accent"
                title="Sign In"
                onClick={openAuthModal}
              >
                {sidebarCollapsed ? "→" : "Sign In"}
              </button>
            )}
          </div>
        </div>
      </aside>
    </>
  );
}

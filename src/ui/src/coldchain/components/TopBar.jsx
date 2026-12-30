import { ThemeSwitch } from "../../components/common";
import { USER_ROLES } from "../../utils/coldChainApi";

export default function TopBar({
  onOpenMobileMenu,
  activeNavLabel,
  isDeveloper,
  overview,
  config,
  onSelectOrg,
  effectiveRole,
  themePref,
  onThemeChange,
  error
}) {
  return (
    <header className="cc-topbar">
      <div className="cc-topbar-left">
        <button
          type="button"
          className="cc-mobile-menu-btn"
          aria-label="Open menu"
          onClick={onOpenMobileMenu}
        >
          ☰
        </button>
        <div className="cc-breadcrumb">
          ThermaRex <span>/</span> <strong>{activeNavLabel}</strong>
        </div>
      </div>

      <div className="cc-topbar-right">
        <select
          aria-label="Select Organization"
          disabled={!isDeveloper || Boolean(overview.scoped_org_id)}
          value={overview.scoped_org_id || config.activeOrgId || ""}
          onChange={(e) => onSelectOrg(e.target.value)}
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

        <ThemeSwitch themePref={themePref} onThemeChange={onThemeChange} />

        <span
          className={`pill ${
            config.sandboxMode ? "pill-demo" : error ? "pill-error" : "pill-live"
          }`}
        >
          {config.sandboxMode ? "SANDBOX" : error ? "OFFLINE" : "LIVE"}
        </span>
      </div>
    </header>
  );
}

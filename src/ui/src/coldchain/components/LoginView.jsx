import { setUiModeFlag } from "../../config/featureFlags";
import { BrandLogo, JsonForm, ThemeSwitch } from "../../components/common";
import { buildLoginFormSchema } from "../schemas/formSchemas";

export default function LoginView({
  authStatus,
  authMode,
  setAuthMode,
  authForm,
  setAuthForm,
  onSubmit,
  busyAction,
  error,
  config,
  onOpenSettings,
  onSwitchUi,
  themePref,
  onThemeChange,
  settingsModal
}) {
  const showDevSetup = authStatus.checked && !authStatus.has_developer;
  const schema = buildLoginFormSchema({ authMode });
  const submitLabel =
    busyAction === "auth"
      ? "Please wait..."
      : authMode === "developer"
        ? "Claim Initial Developer & Sign In"
        : authMode === "register"
          ? "Create Organization & Admin Account"
          : authMode === "join"
            ? "Join Organization"
            : "Sign In";

  return (
    <div className="cc-login-page">
      <header className="cc-login-topbar">
        <BrandLogo />
        <div className="cc-topbar-right">
          <ThemeSwitch themePref={themePref} onThemeChange={onThemeChange} />
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            onClick={onOpenSettings}
          >
            Backend &amp; Sandbox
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
                : "Sign in to ThermaRex"}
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
          style={{
            gridTemplateColumns: showDevSetup ? "repeat(4, 1fr)" : "repeat(3, 1fr)"
          }}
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

        <JsonForm
          schema={schema}
          values={authForm}
          onChange={setAuthForm}
          onSubmit={onSubmit}
          submitLabel={submitLabel}
          submitDisabled={busyAction === "auth"}
        />

        <div className="cc-login-footer">
          <span className="muted" style={{ fontSize: "0.76rem" }}>
            {config.sandboxMode ? "Local Sandbox Active" : `API: ${config.backendUrl}`}
          </span>
        </div>
      </main>

      <footer style={{ textAlign: "center", fontSize: "0.75rem" }} className="muted">
        ThermaRex · Multi-Organization Bridge &amp; Beacon Telemetry Platform
      </footer>
      {settingsModal}
    </div>
  );
}

import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { registerSW } from "virtual:pwa-register";
import App from "./App.jsx";
import ColdChainApp from "./coldchain/ColdChainApp.jsx";
import { resolveUiMode, setUiModeFlag } from "./config/featureFlags.js";
import {
  applyThemeToDocument,
  loadThemePreference,
  saveThemePreference
} from "./config/theme.js";
import "./index.css";

function Root() {
  const [uiMode, setUiMode] = useState(resolveUiMode);
  const [themePref, setThemePref] = useState(loadThemePreference);
  const [needRefresh, setNeedRefresh] = useState(false);
  const [updateSW] = useState(() =>
    registerSW({
      immediate: true,
      onNeedRefresh() {
        setNeedRefresh(true);
      }
    })
  );

  useEffect(() => {
    document.title =
      uiMode === "radar"
        ? "monitoREX Radar — LD2450 Live Monitor"
        : "monitoREX — Facility & Temperature Telemetry";
  }, [uiMode]);

  useEffect(() => {
    applyThemeToDocument(themePref);
    if (themePref !== "system" || !window.matchMedia) {
      return undefined;
    }
    const mq = window.matchMedia("(prefers-color-scheme: light)");
    const onChange = () => applyThemeToDocument("system");
    mq.addEventListener?.("change", onChange);
    return () => mq.removeEventListener?.("change", onChange);
  }, [themePref]);

  const handleSwitchUi = (nextMode) => {
    setUiMode(setUiModeFlag(nextMode));
  };

  const handleThemeChange = (nextTheme) => {
    setThemePref(saveThemePreference(nextTheme));
  };

  if (uiMode === "radar") {
    return (
      <App
        needRefresh={needRefresh}
        onUpdateSW={() => updateSW(true)}
        onSwitchUi={handleSwitchUi}
        themePref={themePref}
        onThemeChange={handleThemeChange}
      />
    );
  }

  return (
    <ColdChainApp
      needRefresh={needRefresh}
      onUpdateSW={() => updateSW(true)}
      onSwitchUi={handleSwitchUi}
      themePref={themePref}
      onThemeChange={handleThemeChange}
    />
  );
}

createRoot(document.getElementById("root")).render(
  <StrictMode>
    <Root />
  </StrictMode>
);

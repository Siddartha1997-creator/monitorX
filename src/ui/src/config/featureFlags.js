const UI_FLAG_STORAGE_KEY = "monitorx_ui_flag";

export const VALID_UI_MODES = ["coldchain", "radar"];

/**
 * Resolve which UI to render:
 * 1) URL query param ?ui=coldchain or ?ui=radar (persists locally when passed)
 * 2) localStorage override
 * 3) Build-time Vite env flag VITE_APP_UI ("coldchain" | "radar")
 * Defaults to "coldchain" (monitorX Bridge & Beacon platform).
 */
export function resolveUiMode() {
  if (typeof window !== "undefined") {
    try {
      const params = new URLSearchParams(window.location.search);
      const fromQuery = (params.get("ui") || "").trim().toLowerCase();
      if (VALID_UI_MODES.includes(fromQuery)) {
        localStorage.setItem(UI_FLAG_STORAGE_KEY, fromQuery);
        return fromQuery;
      }
      const fromStorage = (localStorage.getItem(UI_FLAG_STORAGE_KEY) || "").trim().toLowerCase();
      if (VALID_UI_MODES.includes(fromStorage)) {
        return fromStorage;
      }
    } catch {
      // Ignore storage failures
    }
  }

  const fromEnv = String(import.meta.env.VITE_APP_UI || "coldchain")
    .trim()
    .toLowerCase();
  return VALID_UI_MODES.includes(fromEnv) ? fromEnv : "coldchain";
}

export function setUiModeFlag(mode) {
  const normalized = VALID_UI_MODES.includes(mode) ? mode : "coldchain";
  try {
    localStorage.setItem(UI_FLAG_STORAGE_KEY, normalized);
  } catch {
    // Ignore storage failures
  }
  return normalized;
}

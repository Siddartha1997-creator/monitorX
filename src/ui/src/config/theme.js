export const THEME_STORAGE_KEY = "monitorx_theme";
export const VALID_THEMES = ["system", "light", "dark"];

export const THEME_OPTIONS = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" }
];

export function loadThemePreference() {
  try {
    const saved = (localStorage.getItem(THEME_STORAGE_KEY) || "").trim().toLowerCase();
    return VALID_THEMES.includes(saved) ? saved : "system";
  } catch {
    return "system";
  }
}

export function saveThemePreference(theme) {
  const normalized = VALID_THEMES.includes(theme) ? theme : "system";
  try {
    localStorage.setItem(THEME_STORAGE_KEY, normalized);
  } catch {
    // Ignore storage failures
  }
  return normalized;
}

export function resolveEffectiveTheme(pref) {
  if (pref === "light" || pref === "dark") {
    return pref;
  }
  if (typeof window !== "undefined" && window.matchMedia) {
    return window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
  }
  return "dark";
}

let themeTransitionTimer = null;

export function applyThemeToDocument(pref) {
  const resolved = resolveEffectiveTheme(pref);
  if (typeof document !== "undefined") {
    const root = document.documentElement;
    const prevTheme = root.dataset.theme;
    if (prevTheme && prevTheme !== resolved) {
      root.classList.add("theme-transitioning");
      void root.offsetWidth;
      if (themeTransitionTimer) {
        clearTimeout(themeTransitionTimer);
      }
      themeTransitionTimer = setTimeout(() => {
        root.classList.remove("theme-transitioning");
        themeTransitionTimer = null;
      }, 550);
    }
    root.dataset.theme = resolved;
    root.style.colorScheme = resolved;
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute("content", resolved === "light" ? "#f6f7f4" : "#050b0e");
    }
  }
  return resolved;
}

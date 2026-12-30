import { THEME_OPTIONS } from "../../config/theme";

export default function ThemeSwitch({ themePref = "system", onThemeChange }) {
  return (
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
  );
}

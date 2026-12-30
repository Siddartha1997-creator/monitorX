import { useState } from "react";

function isFieldVisible(field, values) {
  if (typeof field.visibleWhen === "function") {
    return Boolean(field.visibleWhen(values));
  }
  return true;
}

function resolveOption(opt) {
  if (opt && typeof opt === "object") {
    return {
      value: opt.value ?? "",
      label: opt.label ?? String(opt.value ?? ""),
      disabled: Boolean(opt.disabled)
    };
  }
  return { value: opt, label: String(opt), disabled: false };
}

export default function JsonForm({
  schema,
  values,
  onChange,
  onSubmit,
  asDiv = false,
  className = "",
  header = null,
  footer = null,
  submitLabel = "",
  submitDisabled = false,
  submitClassName = "btn btn-accent",
  submitWrapperClassName = ""
}) {
  const [revealed, setRevealed] = useState({});

  const layoutClass =
    schema?.layout === "grid" ? "cc-steps-grid" : "cc-form";
  const combinedClass = [layoutClass, schema?.className || "", className]
    .filter(Boolean)
    .join(" ");

  const applyFieldPatch = (patch) => {
    onChange({ ...values, ...patch });
  };

  const handleFieldChange = (field, rawValue) => {
    const nextValue =
      typeof field.parse === "function" ? field.parse(rawValue) : rawValue;
    if (typeof field.onValueChange === "function") {
      const customPatch = field.onValueChange(nextValue, values);
      applyFieldPatch(
        customPatch && typeof customPatch === "object"
          ? customPatch
          : { [field.name]: nextValue }
      );
      return;
    }
    applyFieldPatch({ [field.name]: nextValue });
  };

  const renderControl = (field) => {
    const rawFieldValue = values[field.name];
    const fieldValue =
      typeof field.format === "function"
        ? field.format(rawFieldValue, values)
        : rawFieldValue ?? "";
    const disabled =
      typeof field.disabled === "function"
        ? Boolean(field.disabled(values))
        : Boolean(field.disabled);
    const required =
      typeof field.required === "function"
        ? Boolean(field.required(values))
        : Boolean(field.required);
    const placeholder =
      typeof field.placeholder === "function"
        ? field.placeholder(values)
        : field.placeholder;
    const minLength =
      typeof field.minLength === "function"
        ? field.minLength(values)
        : field.minLength;

    if (field.type === "select") {
      const opts =
        typeof field.options === "function"
          ? field.options(values)
          : field.options || [];
      const selectEl = (
        <select
          required={required}
          disabled={disabled}
          aria-label={field.ariaLabel}
          value={fieldValue}
          onChange={(e) => handleFieldChange(field, e.target.value)}
        >
          {field.emptyOption !== undefined && field.emptyOption !== null && (
            <option value="">
              {typeof field.emptyOption === "function"
                ? field.emptyOption(values)
                : field.emptyOption}
            </option>
          )}
          {opts.map((raw) => {
            const opt = resolveOption(raw);
            return (
              <option key={String(opt.value)} value={opt.value} disabled={opt.disabled}>
                {opt.label}
              </option>
            );
          })}
        </select>
      );

      if (field.inlineAction && (!field.inlineAction.visibleWhen || field.inlineAction.visibleWhen(values))) {
        return (
          <div className="cc-pw-wrap">
            {selectEl}
            <button
              type="button"
              className={field.inlineAction.className || "btn btn-sm btn-ghost"}
              title={field.inlineAction.title}
              disabled={field.inlineAction.disabled}
              onClick={field.inlineAction.onClick}
            >
              {field.inlineAction.label}
            </button>
          </div>
        );
      }
      return selectEl;
    }

    if (field.type === "password" && field.showToggle) {
      const isVisible = Boolean(revealed[field.name]);
      return (
        <div className={field.toggleWrapClassName || "cc-pw-wrap"}>
          <input
            type={isVisible ? "text" : "password"}
            required={required}
            disabled={disabled}
            minLength={minLength}
            maxLength={field.maxLength}
            autoComplete={field.autoComplete}
            autoCapitalize={field.autoCapitalize}
            autoCorrect={field.autoCorrect}
            spellCheck={field.spellCheck}
            value={fieldValue}
            onChange={(e) => handleFieldChange(field, e.target.value)}
            placeholder={placeholder}
          />
          <button
            type="button"
            className={`btn btn-sm btn-ghost ${field.toggleBtnClassName || ""}`.trim()}
            aria-label={isVisible ? "Hide password" : "Show password"}
            onClick={() =>
              setRevealed((prev) => ({ ...prev, [field.name]: !prev[field.name] }))
            }
          >
            {isVisible ? "Hide" : "Show"}
          </button>
        </div>
      );
    }

    return (
      <input
        type={field.type || "text"}
        required={required}
        disabled={disabled}
        minLength={minLength}
        maxLength={field.maxLength}
        step={field.step}
        autoComplete={field.autoComplete}
        autoCapitalize={field.autoCapitalize}
        autoCorrect={field.autoCorrect}
        spellCheck={field.spellCheck}
        value={fieldValue}
        onChange={(e) => handleFieldChange(field, e.target.value)}
        placeholder={placeholder}
      />
    );
  };

  const renderField = (field, idx) => {
    if (!isFieldVisible(field, values)) return null;
    const key = field.key || field.name || `field-${idx}`;

    if (field.type === "row") {
      return (
        <div key={key} className="field-row">
          {(field.fields || []).map((subField, subIdx) =>
            renderField(subField, `${idx}-${subIdx}`)
          )}
        </div>
      );
    }

    if (field.type === "codebox") {
      return (
        <div key={key} className="cc-code-box">
          {typeof field.text === "function" ? field.text(values) : field.text}
        </div>
      );
    }

    if (field.type === "custom") {
      return (
        <div key={key} className={field.wrapperClassName || undefined}>
          {field.render({ values, applyFieldPatch })}
        </div>
      );
    }

    if (field.type === "checkbox") {
      const labelText =
        typeof field.label === "function" ? field.label(values) : field.label;
      return (
        <label key={key} className="cc-inline-check">
          <input
            type="checkbox"
            checked={Boolean(values[field.name])}
            disabled={
              typeof field.disabled === "function"
                ? Boolean(field.disabled(values))
                : Boolean(field.disabled)
            }
            onChange={(e) => handleFieldChange(field, e.target.checked)}
          />
          <span>{labelText}</span>
        </label>
      );
    }

    if (field.type === "presets") {
      const labelText =
        typeof field.label === "function" ? field.label(values) : field.label;
      const presetList =
        typeof field.options === "function"
          ? field.options(values)
          : field.options || [];
      return (
        <div key={key} className="field">
          <span>{labelText}</span>
          <div className="cc-preset-row">
            {presetList.map((preset) => {
              const active = field.isActive
                ? field.isActive(preset, values)
                : values[field.name] === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  className={`cc-preset-btn ${active ? "active" : ""}`}
                  onClick={() => {
                    if (typeof field.onSelect === "function") {
                      applyFieldPatch(field.onSelect(preset, values));
                    } else {
                      handleFieldChange(field, preset.id);
                    }
                  }}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>
        </div>
      );
    }

    const labelText =
      typeof field.label === "function" ? field.label(values) : field.label;

    return (
      <label key={key} className={`field ${field.fieldClassName || ""}`.trim()}>
        <span>{labelText}</span>
        {renderControl(field)}
      </label>
    );
  };

  const Tag = asDiv ? "div" : "form";
  return (
    <Tag className={combinedClass} onSubmit={asDiv ? undefined : onSubmit}>
      {header}
      {(schema?.fields || []).map((field, idx) => renderField(field, idx))}
      {footer}
      {!footer && submitLabel && (
        submitWrapperClassName ? (
          <div className={submitWrapperClassName} style={{ justifyContent: "flex-end" }}>
            <button type="submit" className={submitClassName} disabled={submitDisabled}>
              {submitLabel}
            </button>
          </div>
        ) : (
          <button type="submit" className={submitClassName} disabled={submitDisabled}>
            {submitLabel}
          </button>
        )
      )}
    </Tag>
  );
}

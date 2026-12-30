export function LogoMark({ alt = "ThermaRex" }) {
  return (
    <span className="cc-brand-mark" aria-hidden="true">
      <img src="./thermarex-logo.png" alt={alt} />
    </span>
  );
}

export default function BrandLogo({
  asButton = false,
  onClick,
  title = "ThermaRex",
  hideTextOnCollapse = false
}) {
  const wordmark = (
    <span className={hideTextOnCollapse ? "cc-brand-text" : undefined}>
      Therma<span className="cc-brand-rex">Rex</span>
    </span>
  );

  if (asButton) {
    return (
      <button type="button" className="cc-brand" title={title} onClick={onClick}>
        <LogoMark />
        {wordmark}
      </button>
    );
  }

  return (
    <div className="cc-brand">
      <LogoMark />
      {wordmark}
    </div>
  );
}

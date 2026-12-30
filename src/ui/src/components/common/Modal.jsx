export default function Modal({
  open,
  title,
  subtitle = "",
  wide = false,
  onClose,
  children,
  footer = null,
  asForm = false,
  onSubmit
}) {
  if (!open) return null;

  const cardClass = `modal-card ${wide ? "cc-modal-wide" : ""}`.trim();
  const header = (
    <div className="modal-header panel-header">
      <div>
        <h2>{title}</h2>
        {subtitle && <p className="modal-subtitle">{subtitle}</p>}
      </div>
      <button className="btn btn-sm btn-ghost" type="button" onClick={onClose}>
        Close
      </button>
    </div>
  );

  if (asForm) {
    return (
      <div className="modal-backdrop" onClick={onClose}>
        <form
          className={cardClass}
          onClick={(e) => e.stopPropagation()}
          onSubmit={onSubmit}
        >
          {header}
          <div className="modal-body">{children}</div>
          {footer}
        </form>
      </div>
    );
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className={cardClass} onClick={(e) => e.stopPropagation()}>
        {header}
        <div className="modal-body">{children}</div>
        {footer}
      </div>
    </div>
  );
}

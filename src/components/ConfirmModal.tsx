interface ConfirmModalProps {
  readonly open: boolean;
  readonly title: string;
  readonly message: string;
  readonly confirmLabel: string;
  readonly cancelLabel?: string;
  readonly danger?: boolean;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}

export function ConfirmModal({
  open,
  title,
  message,
  confirmLabel,
  cancelLabel = "取消",
  danger = false,
  onConfirm,
  onCancel,
}: ConfirmModalProps) {
  if (!open) {
    return null;
  }

  return (
    <div
      className="modal-backdrop confirm-modal-backdrop"
      role="presentation"
      onClick={onCancel}
    >
      <div
        className="match-modal confirm-modal"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="match-modal-header">
          <h2 className="match-modal-title">{title}</h2>
        </div>
        <p className="confirm-modal-message">{message}</p>
        <div className="match-modal-actions">
          <button type="button" className="hud-btn" onClick={onCancel}>
            {cancelLabel}
          </button>
          <button
            type="button"
            className={`hud-btn ${danger ? "is-danger-btn" : "hud-btn-primary"}`}
            onClick={onConfirm}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

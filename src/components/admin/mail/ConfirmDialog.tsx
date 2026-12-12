"use client";

import * as React from "react";

/** Asks before something that can't simply be undone. The browser's own dialog element keeps focus inside and closes on Escape. */
export function ConfirmDialog({
  title,
  children,
  confirm,
  busy = false,
  danger = false,
  onConfirm,
  onClose,
}: {
  title: string;
  children: React.ReactNode;
  confirm: string;
  busy?: boolean;
  danger?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const ref = React.useRef<HTMLDialogElement>(null);
  const titleId = React.useId();
  React.useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);
  return (
    <dialog ref={ref} className="mail-dialog" aria-labelledby={titleId} onClose={onClose}>
      <h2 id={titleId}>{title}</h2>
      <div className="mail-dialog-text">{children}</div>
      <div className="mail-dialog-actions">
        <button type="button" className="mail-btn" onClick={() => ref.current?.close()} disabled={busy}>
          Cancel
        </button>
        <button type="button" className="mail-btn" data-kind={danger ? "danger" : "main"} onClick={onConfirm} disabled={busy} autoFocus>
          {confirm}
        </button>
      </div>
    </dialog>
  );
}

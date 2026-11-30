'use client';

import { useId, useRef } from 'react';
import Modal from '../modals/Modal.js';
import Button from '../ui/Button.js';

/**
 * Asks before an action. Focus starts on Cancel (the safe choice), so Enter never confirms by
 * accident; Escape and the backdrop cancel unless busy. While busy both buttons are disabled.
 */
export default function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  danger = false,
  confirmClassName,
  showClose = true,
  busy = false,
  busyLabel = 'Please wait…',
  disabled = false,
  onConfirm,
  onCancel,
  returnFocusRef,
  children,
}) {
  const messageId = useId();
  const cancelRef = useRef(null);
  return (
    <Modal
      open={open}
      title={title}
      role="alertdialog"
      describedBy={message ? messageId : undefined}
      initialFocusRef={cancelRef}
      returnFocusRef={returnFocusRef}
      showClose={showClose}
      onClose={busy ? undefined : onCancel}
      widthClass="max-w-md"
      footer={
        <>
          <Button ref={cancelRef} variant="secondary" onClick={onCancel} disabled={busy}>
            {cancelLabel}
          </Button>
          <Button
            variant={confirmClassName ? null : danger ? 'danger' : 'primary'}
            className={confirmClassName}
            onClick={onConfirm}
            loading={busy}
            disabled={disabled}
            loadingLabel={busyLabel}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      {message ? (
        <p id={messageId} className="text-sm text-ink-muted">
          {message}
        </p>
      ) : null}
      {children}
    </Modal>
  );
}

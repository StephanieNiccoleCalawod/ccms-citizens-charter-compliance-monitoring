'use client';

import { showActionFailure, showActionSuccess } from '../../lib/ui/action-result.js';
import { useState } from 'react';
import ConfirmDialog from '../dialogs/ConfirmDialog.js';
import PasswordField from '../forms/PasswordField.js';
import { FieldError, RequiredLegend, RequiredMark } from '../forms/Field.js';
import StatusBanner from '../feedback/StatusBanner.js';
import { changeMyPassword } from '../../lib/api/account.js';
import { passwordFormErrors, passwordServerErrors } from '../../lib/ui/account.js';

const EMPTY_VALUES = { current: '', next: '', confirm: '' };

/**
 * My account > Change password, as a modal (the "Change password" button on the page opens it). Same fields,
 * validation (passwordFormErrors) and endpoint (changeMyPassword) as the form it replaced. Nothing is shown as
 * saved until the server confirms it; a failure keeps the modal open with the error shown inside it. The fields
 * are cleared both after a successful change and whenever the modal is dismissed (Cancel, Escape, backdrop),
 * so a password is never left sitting in the fields once the dialog is closed.
 */
export default function ChangePasswordModal({ open, onClose, returnFocusRef, save = changeMyPassword }) {
  const [values, setValues] = useState(EMPTY_VALUES);
  const [errors, setErrors] = useState({});
  const [banner, setBanner] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (key) => (value) => setValues((v) => ({ ...v, [key]: value }));

  function reset() {
    setValues(EMPTY_VALUES);
    setErrors({});
    setBanner(null);
  }

  function handleCancel() {
    if (busy) return;
    reset();
    onClose();
  }

  async function handleConfirm() {
    if (busy) return;
    const found = passwordFormErrors(values);
    setErrors(found);
    setBanner(null);
    if (Object.keys(found).length) return;
    setBusy(true);
    try {
      await save({ current: values.current, next: values.next });
      reset();
      onClose();
      showActionSuccess({ title: 'Password changed', message: 'Your other sessions have been signed out.' });
    } catch (err) {
      const fields = passwordServerErrors(err.details);
      if (Object.keys(fields).length) setErrors(fields);
      // The form keeps what was typed. A change that may have gone through is not sent again (the old password would no
      // longer work): the dialog asks to check first.
      showActionFailure({ title: 'Unable to change password', err: Object.keys(fields).length ? { ...err, message: err?.message, details: fields } : err, message: err.message, retry: handleConfirm, focus: 'current-password' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <ConfirmDialog
      open={open}
      title="Change password"
      confirmLabel="Update password"
      busyLabel="Updating…"
      busy={busy}
      onConfirm={handleConfirm}
      onCancel={handleCancel}
      returnFocusRef={returnFocusRef}
    >
      <div className="space-y-4" aria-label="Change password">
        {banner ? <StatusBanner variant="error" message={banner} /> : null}
        <RequiredLegend />
        <div>
          <label className="label" htmlFor="current-password">
            Current password
            <RequiredMark />
          </label>
          <input
            id="current-password"
            type="password"
            autoComplete="current-password"
            className="input"
            value={values.current}
            onChange={(e) => set('current')(e.target.value)}
            aria-required="true"
            aria-invalid={errors.current ? true : undefined}
            aria-describedby={errors.current ? 'current-password-error' : undefined}
          />
          <FieldError id="current-password-error">{errors.current}</FieldError>
        </div>
        <PasswordField id="new-password" label="New password" value={values.next} onChange={set('next')} error={errors.next ?? null} />
        <div>
          <label className="label" htmlFor="confirm-password">
            Confirm new password
            <RequiredMark />
          </label>
          <input
            id="confirm-password"
            type="password"
            autoComplete="new-password"
            className="input"
            value={values.confirm}
            onChange={(e) => set('confirm')(e.target.value)}
            aria-required="true"
            aria-invalid={errors.confirm ? true : undefined}
            aria-describedby={errors.confirm ? 'confirm-password-error' : undefined}
          />
          <FieldError id="confirm-password-error">{errors.confirm}</FieldError>
        </div>
      </div>
    </ConfirmDialog>
  );
}

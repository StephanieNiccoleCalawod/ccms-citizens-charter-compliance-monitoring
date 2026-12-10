'use client';

import { useEffect, useState } from 'react';
import { ROLES } from 'ccms-shared/roles';
import { getSubmissionWindow, setSubmissionWindow } from '../../lib/api/reports.js';
import { WHOLE_OFFICE, WHOLE_OFFICE_WINDOW_HINT, failureMessage, manilaInputFromIso, submissionWindowErrors } from '../../lib/ui/reports.js';
import Button from '../ui/Button.js';
import ErrorBanner from '../feedback/ErrorBanner.js';
import { RequiredLegend, RequiredMark } from '../forms/Field.js';

/**
 * Reports-module plan, decision 5/9: the per-office staff submission window (Opens at / Closes at, Asia/Manila)
 * that gates when an Office Staff member may Publish their own Transaction Report. Super Admin manages any
 * named office or "Whole Office" (applies the same schedule atomically to all offices); an Office Head manages
 * only their own assigned office (shown read-only on the top row). Office Staff never see this modal at all.
 */
export default function SubmissionWindowPanel({ user, offices = [], onSaved, onSavingChange }) {
  const isSuperAdmin = user.role === ROLES.SUPER_ADMIN;
  const [officeId, setOfficeId] = useState(isSuperAdmin ? '' : (user.officeId ?? ''));
  const [window, setWindowState] = useState(null);
  const [opensAt, setOpensAt] = useState('');
  const [closesAt, setClosesAt] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const isWholeOffice = isSuperAdmin && officeId === WHOLE_OFFICE;
  const assignedOfficeName = offices.find((o) => String(o.office_id).toLowerCase() === String(officeId).toLowerCase())?.office_name ?? '—';

  useEffect(() => {
    onSavingChange?.(saving);
  }, [onSavingChange, saving]);

  useEffect(() => {
    if (!officeId) return undefined;
    let cancelled = false;
    Promise.resolve().then(() => {
      if (cancelled) return;
      setLoading(true);
      setError('');
      return getSubmissionWindow(officeId)
        .then((w) => {
          if (cancelled) return;
          setWindowState(w);
          setOpensAt(manilaInputFromIso(w.opens_at));
          setClosesAt(manilaInputFromIso(w.closes_at));
          setLoading(false);
        })
        .catch((failure) => {
          if (!cancelled) {
            setError(failureMessage(failure));
            setLoading(false);
          }
        });
    });
    return () => { cancelled = true; };
  }, [officeId]);

  const { opensIso, closesIso, requiredError, rangeError, valid: canSave } = submissionWindowErrors({ officeId, opensAt, closesAt });
  const validationError = rangeError || (officeId && !loading && (opensAt || closesAt) ? requiredError : '');

  async function save(event) {
    event.preventDefault();
    if (!canSave || saving) return;
    setSaving(true);
    setError('');
    try {
      const updated = await setSubmissionWindow(
        isWholeOffice
          ? { wholeOffice: true, opensAt: opensIso, closesAt: closesIso }
          : { officeId, opensAt: opensIso, closesAt: closesIso, version: window?.version ?? 0 },
      );
      setWindowState(updated);
      onSaved?.(updated);
    } catch (failure) {
      setError(failureMessage(failure));
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="space-y-4" data-testid="submission-window-panel">
      <p className="text-sm text-slate-500">When Office Staff may publish their own Transaction Report, in Asia/Manila time.</p>
      <ErrorBanner message={officeId ? error : ''} onDismiss={() => setError('')} />
      <form onSubmit={save} className="space-y-4" data-testid="submission-window-form" noValidate>
        <RequiredLegend />
        {isSuperAdmin ? (
          <div className="w-full">
            <label htmlFor="sw-office" className="label">Office<RequiredMark /></label>
            <select
              id="sw-office"
              className="input select-chevron w-full"
              value={officeId}
              onChange={(e) => {
                setOfficeId(e.target.value);
                setWindowState(null);
                setOpensAt('');
                setClosesAt('');
                setError('');
                setLoading(false);
              }}
              aria-describedby={isWholeOffice ? 'sw-whole-office-hint' : undefined}
              data-testid="sw-office"
            >
              <option value="">Choose an office</option>
              <option value={WHOLE_OFFICE}>Whole Office</option>
              {offices.map((o) => <option key={o.office_id} value={o.office_id}>{o.office_name}</option>)}
            </select>
            {isWholeOffice ? (
              <p id="sw-whole-office-hint" className="mt-1.5 text-xs text-slate-600" data-testid="sw-whole-office-hint">
                {WHOLE_OFFICE_WINDOW_HINT}
              </p>
            ) : null}
          </div>
        ) : (
          <div className="w-full">
            <span className="label">Office</span>
            <p
              className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900"
              data-testid="sw-office-readonly"
            >
              {assignedOfficeName}
            </p>
          </div>
        )}

        <div className="space-y-1.5">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2" data-testid="sw-dates-row">
            <div className="min-w-0">
              <label htmlFor="sw-opens" className="label">Opens at<RequiredMark /></label>
              <input
                id="sw-opens"
                type="datetime-local"
                className="input w-full"
                value={officeId ? opensAt : ''}
                disabled={!officeId || loading}
                aria-invalid={rangeError ? true : undefined}
                aria-describedby={validationError ? 'sw-validation-error' : undefined}
                onChange={(e) => setOpensAt(e.target.value)}
              />
            </div>
            <div className="min-w-0">
              <label htmlFor="sw-closes" className="label">Closes at<RequiredMark /></label>
              <input
                id="sw-closes"
                type="datetime-local"
                className="input w-full"
                value={officeId ? closesAt : ''}
                disabled={!officeId || loading}
                aria-invalid={rangeError ? true : undefined}
                aria-describedby={validationError ? 'sw-validation-error' : undefined}
                onChange={(e) => setClosesAt(e.target.value)}
              />
            </div>
          </div>
          {validationError ? (
            <p id="sw-validation-error" role="alert" className="text-xs text-red-600" data-testid="sw-validation-error">
              {validationError}
            </p>
          ) : null}
        </div>

        <div className="flex justify-end pt-2" data-testid="sw-actions-row">
          <Button type="submit" loading={saving} loadingLabel="Saving…" disabled={!canSave || loading} data-testid="submission-window-save">
            Save
          </Button>
        </div>
      </form>
    </section>
  );
}

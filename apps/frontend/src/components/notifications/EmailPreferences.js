'use client';

import { useState } from 'react';
import { apiFetch } from '../../lib/auth/session.js';

const endpoint = '/api/identity/me/notification-preferences';
const categories = {
  OVERDUE: 'Transaction overdue',
  TIME_80: '80% of processing time used',
  HIGH_RISK: 'High risk of finishing late',
  MANY_HIGH_RISK: 'Several requests at high risk',
  COMPLAINT_RESOLVED: 'Complaint resolved',
  COMPLAINT_ACKNOWLEDGED: 'Complaint acknowledged',
  ACCESS_DECISION: 'Access request decisions',
  STAFF_REPORT: 'Staff report published',
  CALENDAR_CHANGE: 'Calendar changes',
  BUSY_DAY: 'Unusually busy day',
};

export default function EmailPreferences() {
  const [values, setValues] = useState(null);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState(false);

  async function update(type) {
    if (pending) return;
    setPending(true);
    setError(false);
    setMessage(type ? 'Saving…' : 'Loading email settings…');
    try {
      const options = type ? { method: 'PUT', body: { email_enabled: { [type]: !values[type] } } } : {};
      const { email_enabled: next } = await apiFetch(endpoint, options);
      if (Object.keys(categories).some((key) => typeof next?.[key] !== 'boolean')) throw new Error();
      setValues(next);
      setMessage(type ? 'Email settings saved.' : '');
    } catch {
      setError(true);
      setMessage(type ? 'Could not save this change. Please try again.' : 'Could not load your email settings.');
    } finally {
      setPending(false);
    }
  }

  return (
    <details className="card p-4" onToggle={(e) => { if (e.currentTarget.open && !values) void update(); }}>
      <summary className="cursor-pointer font-semibold text-maroon-800">Email notifications</summary>
      <p className="mt-2 text-sm text-slate-600">Choose which notices to receive by email. This only affects notices you can see in the app.</p>
      {values && <fieldset disabled={pending} className="mt-3 grid gap-x-6 sm:grid-cols-2">
        <legend className="sr-only">Email preferences by notice type</legend>
        {Object.entries(categories).map(([key, label]) => (
          <label key={key} className="flex min-h-11 cursor-pointer items-center gap-3 border-t border-slate-100 py-2 text-sm">
            <input className="h-4 w-4 accent-maroon-800" type="checkbox" checked={values[key]} onChange={() => update(key)} />
            {label}
          </label>
        ))}
      </fieldset>}
      <div role="status" className={`mt-2 text-sm ${error ? 'text-red-700' : 'text-slate-600'}`}>
        {message}
        {error && <button type="button" onClick={() => update()} className="ml-3 underline">Reload settings</button>}
      </div>
    </details>
  );
}

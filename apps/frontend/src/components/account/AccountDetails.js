import RoleBadge from '../ui/RoleBadge.js';
import { initials, lastSignIn, officeField, signInMethodLabel } from '../../lib/ui/account.js';

/**
 * My account: the person's own details, read-only. `officeName`/`officeError` are the page's own GET /offices/:id
 * lookup (the account only holds the office id), so the Office row always reads the same official name shown in
 * Office & Access Management - never the generic placeholder it used to fall back to. `signIn` is GET /me `sign_in`.
 */
export default function AccountDetails({ account, officeName, officeError, signIn, headerRight }) {
  const rows = [
    ['Employee number', account.employee_no || '—'],
    ['Office', officeField(account.office_id, officeName, officeError)],
    ['Position', account.position || '—'],
    ['Sign-in method', signInMethodLabel(signIn)],
    ['Last sign-in', lastSignIn(account.last_login_at)],
  ];
  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-4">
          <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-pup-maroon text-lg font-bold text-white" aria-hidden="true">
            {initials(account.full_name)}
          </span>
          <div className="min-w-0">
            <p className="flex flex-wrap items-center gap-2">
              <span className="text-lg font-bold text-slate-900">{account.full_name}</span>
              <RoleBadge role={account.role} />
            </p>
            <p className="truncate text-sm text-slate-600">{account.email}</p>
          </div>
        </div>
        {headerRight ? <div className="shrink-0">{headerRight}</div> : null}
      </div>

      <dl className="mt-6 grid gap-x-8 gap-y-4 border-t border-line pt-5 sm:grid-cols-5">
        {rows.map(([label, value]) => (
          <div key={label}>
            <dt className="text-xs font-bold uppercase tracking-wide text-slate-500">{label}</dt>
            <dd className="mt-0.5 break-words text-sm text-slate-900">{value}</dd>
          </div>
        ))}
      </dl>

      <p className="mt-5 rounded-control bg-surface-muted px-4 py-3 text-sm text-slate-600">
        To change your name, email, role or office, ask your Super Admin.
      </p>
    </div>
  );
}

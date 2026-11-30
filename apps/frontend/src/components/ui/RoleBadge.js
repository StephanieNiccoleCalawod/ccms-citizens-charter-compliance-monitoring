import { ROLE_LABELS } from 'ccms-shared/roles';
import { roleBadgeClasses, roleBadgeIcon } from '../../lib/ui/role-style.js';

function RoleMark({ icon }) {
  if (icon === 'shield') {
    return (
      <svg aria-hidden="true" viewBox="0 0 16 16" className="h-3 w-3 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
        <path d="M8 1.75 13 3.5v4.25c0 3.1-2.1 5.65-5 6.5-2.9-.85-5-3.4-5-6.5V3.5L8 1.75Z" />
      </svg>
    );
  }
  if (icon === 'eye') {
    return (
      <svg aria-hidden="true" viewBox="0 0 16 16" className="h-3 w-3 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
        <path d="M1.5 8s2.4-4 6.5-4 6.5 4 6.5 4-2.4 4-6.5 4-6.5-4-6.5-4Z" />
        <circle cx="8" cy="8" r="1.75" />
      </svg>
    );
  }
  return null;
}

/** The role as a maroon/neutral pill with fill-weight and icon hierarchy. Label comes from the shared role list. */
export default function RoleBadge({ role, className = '' }) {
  const icon = roleBadgeIcon(role);
  return (
    <span className={`inline-flex min-h-[22px] items-center justify-center gap-1 whitespace-nowrap rounded-full px-2.5 py-0.5 text-center font-sans text-xs font-semibold leading-tight select-none ${roleBadgeClasses(role)} ${className}`.trim()} data-role={role}>
      <RoleMark icon={icon} />
      <span>{ROLE_LABELS[role] ?? role}</span>
    </span>
  );
}

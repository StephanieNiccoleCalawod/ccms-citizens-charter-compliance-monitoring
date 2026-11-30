// One place that decides the style and icon of each role badge. Role values and labels come from ccms-shared; this only styles them.
// Roles use the PUP maroon fill-weight hierarchy and neutrals so they never collide with green/amber/red status or result badges.
export const ROLE_BADGE_CLASSES = Object.freeze({
  super_admin: 'border border-maroon-900 bg-maroon-900 font-bold text-white',
  executive: 'border border-pup-maroon bg-maroon-100 text-maroon-900',
  office_head: 'border border-pup-maroon bg-surface text-pup-maroon',
  office_staff: 'border border-line bg-surface-muted text-ink',
});

export const ROLE_BADGE_ICONS = Object.freeze({
  super_admin: 'shield',
  executive: 'eye',
});

const FALLBACK = 'border border-slate-200 bg-slate-100 text-slate-700';

/** The classes for a role value; a role this app does not know gets a neutral grey. */
export const roleBadgeClasses = (role) => ROLE_BADGE_CLASSES[role] ?? FALLBACK;

/** Optional semantic role icon ('shield' | 'eye' | null). */
export const roleBadgeIcon = (role) => ROLE_BADGE_ICONS[role] ?? null;

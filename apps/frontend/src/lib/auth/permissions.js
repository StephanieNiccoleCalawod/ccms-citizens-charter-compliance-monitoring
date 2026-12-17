// What a role may see and where it lands after sign-in. The role table lives in ccms-shared so the
// screens and the services agree; the services still enforce every rule on the server.
import { navForRole } from 'ccms-shared/nav';
import { ROLES } from 'ccms-shared/roles';
import { clerkEnabled } from './provider.js';

export { landingForRole, navForRole } from 'ccms-shared/nav';
export { ROLE_LABELS } from 'ccms-shared/roles';

/** The audit log is for Super Admin only: nobody else gets the menu item (the Logs service also answers 403 to Office Staff and Executive). */
export function logsNav(role) {
  return role === ROLES.SUPER_ADMIN ? { section: 'Administration', label: 'Logs', href: '/logs' } : null;
}

/**
 * Clerk sign-in access (Landas 1): the Super Admin approves people who signed in with Clerk. It lives in the Accounts page's
 * own "Clerk Sign-in Access" tab now, not a sidebar item of its own, so this no longer feeds appNavForRole; kept for the
 * Accounts page (and old links to /settings/clerk-access) to ask the same question: is Clerk switched on for this role.
 * (NEXT_PUBLIC_AUTH_PROVIDER dual or clerk, with a publishable key); Identity answers 404/403 otherwise.
 */
export function clerkAccessNav(role) {
  return role === ROLES.SUPER_ADMIN && clerkEnabled() ? { section: 'Administration', label: 'Clerk sign-in access', href: '/settings/clerk-access' } : null;
}

/** The Student and Alumni Registry import (CC043) is for Super Admin only: nobody else gets the menu item (the page and the services check the role too). */
export function registryNav(role) {
  return role === ROLES.SUPER_ADMIN ? { section: 'Administration', label: 'Registry', href: '/registry' } : null;
}

/**
 * Roles with the Reports page (CC029-CC031 and UAT-06). Office Staff always get the item now: their own
 * transaction log (UAT-06) needs no switch or grant at all, the server enforces that on its own route, and the
 * page itself (ReportsPage.js) shows Office Staff only their own log plus Report by Person while access.reports
 * (STAFF_VIEW_REPORTS or a REPORTS_PER_PERSON/EXPORT_CSV grant) is on - never the office report list.
 */
export const REPORT_PAGE_ROLES = Object.freeze([ROLES.SUPER_ADMIN, ROLES.OFFICE_HEAD, ROLES.EXECUTIVE]);
export const reportsNav = (role, _access = {}) => (REPORT_PAGE_ROLES.includes(role) || role === ROLES.OFFICE_STAFF ? { section: 'Main', label: 'Reports', href: '/reports' } : null);

/** Roles with the staff Complaints page (CC034 / CC035). Office Staff get the item only while switch STAFF_VIEW_COMPLAINTS is on (`access.complaints`, from GET /me); Oversight answers 403 to them otherwise. */
export const COMPLAINT_PAGE_ROLES = Object.freeze([ROLES.SUPER_ADMIN, ROLES.OFFICE_HEAD, ROLES.EXECUTIVE]);
export const complaintsNav = (role, access = {}) => (COMPLAINT_PAGE_ROLES.includes(role) || (role === ROLES.OFFICE_STAFF && access.complaints === true) ? { section: 'Main', label: 'Complaints', href: '/complaints' } : null);

/** Roles with the Transactions list and detail. Executive is read-only (CC027 / K14): no start, hold, resume, complete or cancel. */
export const TRANSACTION_PAGE_ROLES = Object.freeze([ROLES.SUPER_ADMIN, ROLES.OFFICE_HEAD, ROLES.OFFICE_STAFF, ROLES.EXECUTIVE]);
/**
 * Roles that may start or act on a transaction (the Add Transaction page and the acknowledgement slip, which names the officer).
 * REV-03 (December 14, 2026): Super Admin manages the system and no longer serves clients, so it reads transactions (campus-wide)
 * but never starts, holds, resumes, completes, cancels or rates one; Operations answers 403 to it on every write.
 */
export const TRANSACTION_OPERATOR_ROLES = Object.freeze([ROLES.OFFICE_HEAD, ROLES.OFFICE_STAFF]);
/** REV-03: only the Office Head of the transaction's office may cancel it (Operations answers 403 to everyone else). */
export const TRANSACTION_CANCEL_ROLES = Object.freeze([ROLES.OFFICE_HEAD]);

/**
 * The Transactions menu item. Starting a transaction is not a menu item: it is the "+ Add Transaction" button on that page, which
 * opens /transactions/new (operators only). The menu item is only a convenience: the Operations service decides which rows each
 * role may see and which fields an Executive gets, so hiding or showing the item is not the security boundary.
 */
export function transactionsNav(role) {
  return TRANSACTION_PAGE_ROLES.includes(role) ? { section: 'Main', label: 'Transactions', href: '/transactions' } : null;
}

/** CC027 / K14: the Executive reads transactions but never acts on them, and never sees staff, client or counter details. */
export const isTransactionReadOnly = (role) => role === ROLES.EXECUTIVE;

/** The menu item that is the current page: the longest address that matches (so /transactions/new and a transaction's page keep Transactions current). */
export function activeNavHref(items, pathname) {
  let best = null;
  for (const item of items ?? []) {
    const match = pathname === item.href || (item.href !== '/' && pathname.startsWith(`${item.href}/`));
    if (match && (best === null || item.href.length > best.length)) best = item.href;
  }
  return best;
}

/**
 * The menu a signed-in role sees: the shared menu plus the pages the frontend adds (empty when the role is not recognized).
 * Settings (D8-20), Roles and permissions, and Security and sessions are not sidebar items: they live in the dedicated
 * Account Settings sidebar (see AccountShell / lib/ui/account-nav.js), reached from the account dropdown in AppShell's header.
 */
export function appNavForRole(role, access = {}) {
  const shared = navForRole(role);
  if (shared.length === 0) return shared;
  const lateRisk = { section: 'Main', label: 'Late risk', href: '/late-risk' };
  return [...shared, transactionsNav(role), reportsNav(role, access), complaintsNav(role, access), lateRisk, registryNav(role), logsNav(role)].filter(Boolean);
}

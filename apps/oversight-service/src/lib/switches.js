import { ROLES, createSwitchGate, hasGrant, requireSwitchForStaff } from 'ccms-shared';

// CC056: what Office Staff may read here (reports: switch STAFF_VIEW_REPORTS, complaints: STAFF_VIEW_COMPLAINTS) is decided by the
// Super Admin's switches, asked of Identity and remembered for 10 seconds. Unreachable Identity = off. Other roles are not decided by a switch.
let gate = null;
export const getSwitchGate = () => (gate ??= createSwitchGate());
/** Tests only: replace the gate (null = the real one). */
export const setSwitchGate = (replacement) => { gate = replacement; };
export const requireStaffSwitch = (user, key) => requireSwitchForStaff(user, key, getSwitchGate());

// S8-52: an Office Staff member may read this office's reports with the STAFF_VIEW_REPORTS switch OR an active
// report-access grant ("Reports per person" or "Export reports to CSV"). Either grant opens the published reports
// of their own office (listReports/fetchReport already scope Office Staff to their office and non-draft rows). The
// CSV download still checks EXPORT_CSV on its own route, so the two grants stay independent. Other roles: no-op here.
export async function requireReportRead(user) {
  if (user.role === ROLES.OFFICE_STAFF && (await hasGrant(user, 'REPORTS_PER_PERSON') || await hasGrant(user, 'EXPORT_CSV'))) return;
  await requireStaffSwitch(user, 'STAFF_VIEW_REPORTS');
}

// A CSV grant opens the existing office-report list and download only; it does not authorize producing a per-person
// report. This deliberately mirrors Operations' /reports/people gate so Oversight never promises a personal draft
// that Operations will refuse to generate.
export async function requirePersonalReportRead(user) {
  if (user.role === ROLES.OFFICE_STAFF && await hasGrant(user, 'REPORTS_PER_PERSON')) return;
  await requireStaffSwitch(user, 'STAFF_VIEW_REPORTS');
}

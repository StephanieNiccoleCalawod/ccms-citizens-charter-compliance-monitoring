import { ROLES, createSwitchGate, hasGrant, requireSwitchForStaff } from 'ccms-shared';

// CC056: what Office Staff may read here (reports: switch STAFF_VIEW_REPORTS, complaints: STAFF_VIEW_COMPLAINTS) is decided by the
// Super Admin's switches, asked of Identity and remembered for 10 seconds. Unreachable Identity = off. Other roles are not decided by a switch.
let gate = null;
export const getSwitchGate = () => (gate ??= createSwitchGate());
/** Tests only: replace the gate (null = the real one). */
export const setSwitchGate = (replacement) => { gate = replacement; };
export const requireStaffSwitch = (user, key) => requireSwitchForStaff(user, key, getSwitchGate());

/**
 * Reading reports (list, one report, its CSV). Office Staff need the switch STAFF_VIEW_REPORTS, OR the granted permission
 * "Export reports to CSV" (S8-52): the person was told they can reach a report of their own office and download it, so the list and the
 * report must open for them too. They still see only published and superseded reports of their own office (listReports and
 * fetchReport decide that), never drafts. Other roles are not decided by a switch.
 */
export async function requireReportRead(user) {
  if (user.role === ROLES.OFFICE_STAFF && await hasGrant(user, 'EXPORT_CSV')) return;
  await requireStaffSwitch(user, 'STAFF_VIEW_REPORTS');
}

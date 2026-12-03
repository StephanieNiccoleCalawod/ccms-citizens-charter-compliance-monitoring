import { ROLES, hasGrant, requirePermission } from 'ccms-shared';
import { requireStaffSwitch } from '../../lib/switches.js';
import { getDb } from '../../lib/data-source.js';
import { fetchReport } from './reports.js';

const canRead = requirePermission([ROLES.SUPER_ADMIN, ROLES.EXECUTIVE, ROLES.OFFICE_HEAD, ROLES.OFFICE_STAFF]);

/**
 * One access rule for every report download (CSV, Excel, Word), so the three can never differ.
 * S8-52: an Office Staff member with the granted permission "Export reports to CSV" may download without the staff switch.
 * UAT-08: Excel and Word use that same permission (no new permission key).
 */
export async function loadReportForExport(request, id) {
  const user = await canRead(request);
  if (!(user.role === ROLES.OFFICE_STAFF && await hasGrant(user, 'EXPORT_CSV'))) await requireStaffSwitch(user, 'STAFF_VIEW_REPORTS');
  return fetchReport(await getDb(), user, id);
}

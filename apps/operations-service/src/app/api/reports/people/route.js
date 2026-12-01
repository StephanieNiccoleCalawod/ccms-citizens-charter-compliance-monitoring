import { ROLES, hasGrant, json, requirePermission, route } from 'ccms-shared';
import { getDb } from '../../../../lib/data-source.js';
import { readPeopleReport } from '../../../../modules/reports/people.js';
import { requireStaffSwitch } from '../../../../modules/transaction/switches.js';

export const dynamic = 'force-dynamic';
// Per-person reports are for the Office Head (own office) and Office Staff (only their own, read-only). The Super Admin reads published
// office reports instead and does not make per-person or all-offices reports; the Executive never sees a person (R-03).
const canRead = requirePermission([ROLES.OFFICE_HEAD, ROLES.OFFICE_STAFF]);
export const GET = route(async (request) => {
  const user = await canRead(request);
  // S8-52: an Office Staff member with the granted permission "Reports per person" opens the report of their own person, read-only.
  const granted = user.role === ROLES.OFFICE_STAFF && await hasGrant(user, 'REPORTS_PER_PERSON');
  if (!granted) await requireStaffSwitch(user, 'STAFF_VIEW_REPORTS');
  return json(await readPeopleReport(await getDb(), user, new URL(request.url).searchParams), 200, { 'cache-control': 'private, no-store' });
});

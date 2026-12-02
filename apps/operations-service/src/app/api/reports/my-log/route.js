import { ROLES, json, requirePermission, route } from 'ccms-shared';
import { getDb } from '../../../../lib/data-source.js';
import { readMyLog } from '../../../../modules/reports/my-log.js';

export const dynamic = 'force-dynamic';
// UAT-06: the caller's OWN transaction log (Office Staff and Office Head). No staff switch and no grant: it is always the caller's own.
// It takes no person: another person's log (person_id) is a 403. Nothing is stored, so an Office Head's log can never be listed to staff.
const canRead = requirePermission([ROLES.OFFICE_HEAD, ROLES.OFFICE_STAFF]);
export const GET = route(async (request) => {
  const user = await canRead(request);
  return json(await readMyLog(await getDb(), user, new URL(request.url).searchParams), 200, { 'cache-control': 'private, no-store' });
});

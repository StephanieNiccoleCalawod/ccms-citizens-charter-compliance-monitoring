import { ROLES, json, requirePermission, route } from 'ccms-shared';
import { officeChannel, publishRefresh } from 'ccms-shared/realtime';
import { getDb } from '../../../../../lib/data-source.js';
import { acknowledgeComplaint } from '../../../../../modules/complaints/handling.js';

export const dynamic = 'force-dynamic';
// Super Admin and Office Head (own office). Office Staff and the Executive: 403.
const canHandle = requirePermission([ROLES.SUPER_ADMIN, ROLES.OFFICE_HEAD]);

export const POST = route(async (request, { params }) => {
  const user = await canHandle(request);
  const complaint = await acknowledgeComplaint(await getDb(), user, params.id);
  await publishRefresh({ channels: [officeChannel(complaint.office_id)], feeds: ['oversight'] }); // the office's bells ask again; never fails the request
  return json(complaint, 200, { 'cache-control': 'no-store' });
});

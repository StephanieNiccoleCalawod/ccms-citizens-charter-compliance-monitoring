import { clientIp, json, readJson, requirePermission, route } from 'ccms-shared';
import { getDb } from '../../../../../../lib/data-source.js';
import { QUEUE_ROLES, cancelTicketAsStaff } from '../../../../../../modules/queue/tickets.js';

export const dynamic = 'force-dynamic';

// POST /queue/tickets/:id/cancel { reason_code?, explanation?, reason?, version? }
// Staff-side removal of an eligible WAITING ticket with a required cancellation reason and audit trail.
const canUse = requirePermission(QUEUE_ROLES);

export const POST = route(async (request, { params }) => {
  const actor = await canUse(request);
  const { id } = await params;
  const body = await readJson(request);
  const result = await cancelTicketAsStaff(
    await getDb(),
    { now: () => new Date() },
    actor,
    id,
    body,
    { ipAddress: clientIp(request) ?? null },
  );
  return json(result, 200, { 'cache-control': 'no-store' });
});

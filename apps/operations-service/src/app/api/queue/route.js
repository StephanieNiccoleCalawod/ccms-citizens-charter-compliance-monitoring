import { json, requirePermission, route, ROLES } from 'ccms-shared';
import { getDb } from '../../../lib/data-source.js';
import { runtimeDeps } from '../../../modules/transaction/deps.js';
import { QUEUE_ROLES, getQueueBoard } from '../../../modules/queue/tickets.js';

export const dynamic = 'force-dynamic';

// CC039: GET /queue?office_id= - today's queue of one office (called tickets, then the waiting line in call order).
// Office Head / Office Staff: their own office (office_id may be left out); Super Admin: any office, office_id required.
// Executive: any selected office, read only. Also the source of the CC040 ticket picker.
const canUse = requirePermission([...QUEUE_ROLES, ROLES.EXECUTIVE]);

export const GET = route(async (request) => {
  const actor = await canUse(request);
  const board = await getQueueBoard(await getDb(), runtimeDeps(), actor, new URL(request.url).searchParams);
  if (actor.role === ROLES.EXECUTIVE) {
    const safeTicket = ({ ticket_id, ticket_no, office_id, lane, status, issued_at, called_at, served_at, skip_count, services }) => ({ ticket_id, ticket_no, office_id, lane, status, issued_at, called_at, served_at, skip_count, services });
    return json({ office_id: board.office_id, queue_date: board.queue_date, now: board.now, counts: board.counts,
      queue_empty: board.queue_empty, called: board.called.map(safeTicket), waiting: board.waiting.map(safeTicket), served_recent: board.served_recent.map(safeTicket) }, 200, { 'cache-control': 'no-store' });
  }
  return json(board, 200, { 'cache-control': 'no-store' });
});

import { idempotentWrite } from '../../../modules/transaction/idempotency.js';
import { requireTransactionWrite } from '../../../modules/transaction/write-access.js';
import { clientIp, json, readJson, requirePermission, route } from 'ccms-shared';
import { getDb } from '../../../lib/data-source.js';
import { notifyTransactionChanged } from '../../../lib/notify.js';
import { OPERATOR_ROLES, TRANSACTION_READ_ROLES } from '../../../modules/transaction/access.js';
import { runtimeDeps } from '../../../modules/transaction/deps.js';
import { listTransactions } from '../../../modules/transaction/list.js';
import { startTransaction } from '../../../modules/transaction/start.js';

export const dynamic = 'force-dynamic';

// Writes: Office Head and Office Staff; Super Admin and Executive get 403. The office of the service is checked in the module.
const canUse = requireTransactionWrite(OPERATOR_ROLES);
// Reads: the same roles plus Executive, read-only across offices (CC027 / K14), answered with the Executive allowlist.
const canRead = requirePermission(TRANSACTION_READ_ROLES, 'campus');

// GET /transactions?status=&service_id=&counter_id=&office_id=&from=&to=&q=&page=&page_size= — scoped by role.
export const GET = route(async (request) => {
  const user = await canRead(request);
  return json(await listTransactions(await getDb(), user, new URL(request.url).searchParams));
});

// POST /transactions — start a transaction (CC021; with started_at / ended_at / backdate_reason it is CC026).
export const POST = route(async (request) => {
  const user = await canUse(request);
  const db = await getDb();
  const body = await readJson(request);
  const transaction = await idempotentWrite(db, user, request, 'start', body,
    (manager) => startTransaction(manager, runtimeDeps(), user, body, { ipAddress: clientIp(request) }));
  await notifyTransactionChanged(transaction, user);
  return json(transaction, 201);
});

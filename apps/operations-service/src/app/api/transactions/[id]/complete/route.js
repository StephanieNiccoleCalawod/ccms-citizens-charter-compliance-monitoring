import { idempotentWrite } from '../../../../../modules/transaction/idempotency.js';
import { requireTransactionWrite } from '../../../../../modules/transaction/write-access.js';
import { clientIp, isUuid, json, route } from 'ccms-shared';
import { getDb } from '../../../../../lib/data-source.js';
import { notifyTransactionChanged } from '../../../../../lib/notify.js';
import { OPERATOR_ROLES } from '../../../../../modules/transaction/access.js';
import { completeTransaction } from '../../../../../modules/transaction/complete.js';
import { notFound } from '../../../../../modules/transaction/db.js';
import { runtimeDeps } from '../../../../../modules/transaction/deps.js';
import { readOptionalJson } from '../../../../../modules/transaction/http.js';

export const dynamic = 'force-dynamic';

const canUse = requireTransactionWrite(OPERATOR_ROLES);

// POST /transactions/:id/complete {} (or { ended_at, backdate_reason }) — saves the end time at the click, then computes the result.
export const POST = route(async (request, { params }) => {
  const user = await canUse(request);
  if (!isUuid(params.id)) throw notFound();
  const body = await readOptionalJson(request);
  const transaction = await idempotentWrite(await getDb(), user, request, `complete:${params.id}`, body,
    (manager) => completeTransaction(manager, runtimeDeps(), user, params.id, body, { ipAddress: clientIp(request) }));
  await notifyTransactionChanged(transaction, user);
  return json(transaction);
});

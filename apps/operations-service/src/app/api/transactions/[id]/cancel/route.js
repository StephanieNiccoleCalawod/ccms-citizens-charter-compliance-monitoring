import { requireTransactionWrite } from '../../../../../modules/transaction/write-access.js';
import { ROLES, clientIp, isUuid, json, readJson, route } from 'ccms-shared';
import { getDb } from '../../../../../lib/data-source.js';
import { notifyTransactionChanged } from '../../../../../lib/notify.js';
import { cancelTransaction } from '../../../../../modules/transaction/cancel.js';
import { notFound } from '../../../../../modules/transaction/db.js';

export const dynamic = 'force-dynamic';

// Office Head of the transaction office only.
const canCancel = requireTransactionWrite([ROLES.OFFICE_HEAD]);

// POST /transactions/:id/cancel { reason }
export const POST = route(async (request, { params }) => {
  const user = await canCancel(request);
  if (!isUuid(params.id)) throw notFound();
  const transaction = await cancelTransaction(await getDb(), user, params.id, await readJson(request), { ipAddress: clientIp(request) });
  await notifyTransactionChanged(transaction, user);
  return json(transaction);
});

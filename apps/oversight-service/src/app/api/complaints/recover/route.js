import { json, readJson, route } from 'ccms-shared';
import { getDb } from '../../../../lib/data-source.js';
import { background } from '../../../../lib/background.js';
import { limitRequest } from '../../../../modules/complaints/complaints.js';
import { RECOVERY_MESSAGE, recoverReferences, validateRecoveryEmail } from '../../../../modules/complaints/recovery.js';

export const dynamic = 'force-dynamic';

// POST /complaints/recover { email } (DEF-10 D): "Send my reference number again". Public; rate limited per client address, and per
// address inside recoverReferences. The answer is the SAME whether or not a complaint exists for that address; the lookup and the send run
// after the response, so neither the body nor the response time says whether there was a match. The email only ever goes to the address
// stored on the complaint (a typed address that matches nothing gets nothing), never to a different one.
export const POST = route(async (request, { correlationId }) => {
  const limited = await limitRequest(request, correlationId, 'recover');
  if (limited) return limited;
  const email = validateRecoveryEmail(await readJson(request));
  background(async () => recoverReferences(await getDb(), email));
  return json({ message: RECOVERY_MESSAGE }, 202, { 'cache-control': 'no-store' });
});

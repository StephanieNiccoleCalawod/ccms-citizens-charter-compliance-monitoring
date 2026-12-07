import { json, readJson, route } from 'ccms-shared';
import { getDb } from '../../../../lib/data-source.js';
import { askedTooManyMisses, complaintStatus, complaintStatusDetail, limitRequest, recordMiss } from '../../../../modules/complaints/complaints.js';

export const dynamic = 'force-dynamic';

// Public; rate limited per client address, plus a back-off after repeated misses (a wrong reference counts, a right one does not).
async function guarded(request, correlationId, lookup) {
  const limited = (await limitRequest(request, correlationId, 'status')) ?? (await askedTooManyMisses(request, correlationId));
  if (limited) return limited;
  try {
    return json(await lookup(), 200, { 'cache-control': 'no-store' });
  } catch (err) {
    if (err?.code === 'COMPLAINT_NOT_FOUND') await recordMiss(request).catch(() => {});
    throw err;
  }
}

// POST /complaints/status { reference } (DEF-10 C): the lookup the page uses. The reference travels in the body, never in a URL, so it does
// not land in browser history, gateway or server logs, or referrers. A new-format reference shows status, filed date, due date and the reply.
export const POST = route(async (request, { correlationId }) => {
  const body = await readJson(request);
  return guarded(request, correlationId, async () => complaintStatusDetail(await getDb(), body.reference));
});

// GET /complaints/status?ref= (kept only until the front end sends POST; delete it then): status only, for any reference. It never
// returns the dates or the reply, so a reference that sits in a URL cannot be used to read one.
export const GET = route(async (request, { correlationId }) =>
  guarded(request, correlationId, async () => complaintStatus(await getDb(), new URL(request.url).searchParams.get('ref'))));

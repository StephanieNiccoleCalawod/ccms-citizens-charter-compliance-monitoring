import { ROLES, json, readJson, route } from 'ccms-shared';
import { getDb } from '../../../../lib/data-source.js';
import { guard } from '../../../../lib/guard.js';
import { readPreferences, updatePreferences } from '../../../../lib/notification-preferences.js';

export const dynamic = 'force-dynamic';
// REV-06: the Executive has no notices and gets no notice email, so there is nothing for them to set. An own-setting change is not a
// data write, so the read-only rule is skipped (selfService), like /me/password.
const signedIn = guard([ROLES.SUPER_ADMIN, ROLES.OFFICE_HEAD, ROLES.OFFICE_STAFF], 'campus', { selfService: true });
const noStore = { 'cache-control': 'no-store' };

// GET /me/notification-preferences — the caller's email choice per notice type: { email_enabled: { OVERDUE: true, ... } }. On unless switched off.
export const GET = route(async (request) => {
  const user = await signedIn(request);
  return json({ email_enabled: await readPreferences(await getDb(), user.id) }, 200, noStore);
});

// PUT /me/notification-preferences { email_enabled: { HIGH_RISK: false } } — change some types; the others stay as they are.
export const PUT = route(async (request) => {
  const user = await signedIn(request);
  return json(await updatePreferences(await getDb(), user, await readJson(request)), 200, noStore);
});

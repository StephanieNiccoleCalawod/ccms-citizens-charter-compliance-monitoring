import { ROLES, json, readJson, route } from 'ccms-shared';
import { clerkStatusForEmail } from '../../../../lib/clerk-access.js';
import { clerkSettings, requireClerkEnabled } from '../../../../lib/clerk.js';
import * as directoryLookup from '../../../../lib/clerk-directory.js';
import { getDb } from '../../../../lib/data-source.js';
import { guard } from '../../../../lib/guard.js';

export const dynamic = 'force-dynamic';
// The same permission as creating an account (POST /accounts): Super Admin only.
const superAdminOnly = guard([ROLES.SUPER_ADMIN]);

// POST /accounts/clerk-lookup { email } — Super Admin, Add Account form ("Find in Clerk"): the Clerk logins whose VERIFIED
// email is exactly this one, a pending invitation for it, and a CCCMS account that already uses it. Read only: nothing is
// saved and nothing in Clerk changes. The email is sent in the body, not the URL, so it stays out of access logs.
// 404 unless Clerk sign-in and the directory (CLERK_DIRECTORY_ENABLED) are on.
export const POST = route(async (request) => {
  const settings = requireClerkEnabled(clerkSettings());
  const directory = directoryLookup.requireDirectory(directoryLookup.directorySettings());
  await superAdminOnly(request);
  const body = await readJson(request);
  const invitations = directoryLookup.invitationsAvailable(directoryLookup.invitationSettings());
  return json(await clerkStatusForEmail(await getDb(), body?.email, settings, directory, directoryLookup, { invitations }), 200, { 'cache-control': 'no-store' });
});

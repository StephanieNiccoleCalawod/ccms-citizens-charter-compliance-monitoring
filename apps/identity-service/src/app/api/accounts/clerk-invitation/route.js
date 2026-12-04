import { ROLES, clientIp, json, readJson, route } from 'ccms-shared';
import { createAccountWithInvitation } from '../../../../lib/clerk-access.js';
import { clerkSettings, requireClerkEnabled } from '../../../../lib/clerk.js';
import * as directoryLookup from '../../../../lib/clerk-directory.js';
import { getDb } from '../../../../lib/data-source.js';
import { guard } from '../../../../lib/guard.js';

export const dynamic = 'force-dynamic';
// The same permission as creating an account (POST /accounts) and inviting one (POST /accounts/{id}/clerk-invitation).
const superAdminOnly = guard([ROLES.SUPER_ADMIN]);

// POST /accounts/clerk-invitation { ...the Add Account fields } — Super Admin, Add Account form ("Send invitation"): saves
// the new account and sends its Clerk invitation (Flow A). 409 CLERK_USER_EXISTS / CLERK_INVITATION_PENDING (with the
// status) when the email already has a Clerk login or a waiting invitation: then nothing is saved. 201 { account,
// invitation: { sent, invited_at | code, message } }. 404 unless Clerk sign-in and invitations are on.
export const POST = route(async (request, { correlationId }) => {
  const settings = requireClerkEnabled(clerkSettings());
  const invitations = directoryLookup.requireInvitations(directoryLookup.invitationSettings());
  const user = await superAdminOnly(request);
  const result = await createAccountWithInvitation(await getDb(), user, await readJson(request), settings, invitations, directoryLookup, {
    ipAddress: clientIp(request),
    correlationId,
  });
  return json(result, 201, { 'cache-control': 'no-store' });
});

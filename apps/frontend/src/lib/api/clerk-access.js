// Clerk sign-in access (Landas 1), Super Admin only. All through the gateway to Identity.
//   GET    /api/identity/clerk-access/requests        -> { items: [{ clerk_user_id, email, first_seen_at, last_seen_at, suggested_account }] }
//   DELETE /api/identity/clerk-access/requests/{id}   -> 204 (dismiss a pending sign-in)
//   GET    /api/identity/clerk-access/links           -> { items: [{ account_id, linked_at, linked_by }] }
//   PUT    /api/identity/accounts/{id}/clerk-link     { clerk_user_id } -> { account_id, linked_at, linked_by }
//   DELETE /api/identity/accounts/{id}/clerk-link     -> 204
import { apiFetch } from '../auth/session.js';
import { ACCOUNTS_API, IDENTITY_API } from './identity.js';

const BASE = `${IDENTITY_API}/clerk-access`;

export const listClerkAccessRequests = () => apiFetch(`${BASE}/requests`);
export const dismissClerkAccessRequest = (clerkUserId) => apiFetch(`${BASE}/requests/${encodeURIComponent(clerkUserId)}`, { method: 'DELETE' });
export const listClerkLinks = () => apiFetch(`${BASE}/links`);
export const linkAccountToClerk = (accountId, clerkUserId) =>
  apiFetch(`${ACCOUNTS_API}/${encodeURIComponent(accountId)}/clerk-link`, { method: 'PUT', body: { clerk_user_id: clerkUserId } });
export const unlinkAccountFromClerk = (accountId) => apiFetch(`${ACCOUNTS_API}/${encodeURIComponent(accountId)}/clerk-link`, { method: 'DELETE' });

// Flow B (only while Identity has CLERK_DIRECTORY_ENABLED and a Clerk Secret Key; GET /links says so in `directory`):
//   GET /api/identity/accounts/{id}/clerk-match            -> { account_id, email, matches: [{ clerk_user_id, email, name, banned, locked, already_linked }] }
//   PUT /api/identity/accounts/{id}/clerk-link  { clerk_user_id, via: 'directory' }
export const findClerkLoginForAccount = (accountId) => apiFetch(`${ACCOUNTS_API}/${encodeURIComponent(accountId)}/clerk-match`);
export const linkAccountFromDirectory = (accountId, clerkUserId) =>
  apiFetch(`${ACCOUNTS_API}/${encodeURIComponent(accountId)}/clerk-link`, { method: 'PUT', body: { clerk_user_id: clerkUserId, via: 'directory' } });

// Flow A (only while Identity has CLERK_INVITATIONS_ENABLED and a Clerk Secret Key; GET /links says so in `invitations`):
//   POST   /api/identity/accounts/{id}/clerk-invitation -> 201 { account_id, invited_at }
//   DELETE /api/identity/accounts/{id}/clerk-invitation -> 200 { account_id, revoked_in_clerk }
export const sendClerkInvitationForAccount = (accountId) =>
  apiFetch(`${ACCOUNTS_API}/${encodeURIComponent(accountId)}/clerk-invitation`, { method: 'POST' });
export const revokeClerkInvitationForAccount = (accountId) =>
  apiFetch(`${ACCOUNTS_API}/${encodeURIComponent(accountId)}/clerk-invitation`, { method: 'DELETE' });

/** Active accounts for the "bind to" choice (the Accounts API pages at most 100 per request). */
export async function listActiveAccounts() {
  const items = [];
  for (let page = 1; page <= 50; page += 1) {
    const body = await apiFetch(`${ACCOUNTS_API}?status=active&page=${page}&page_size=100`);
    items.push(...(body?.items ?? []));
    if (!body || items.length >= body.total || !body.items?.length) break;
  }
  return items;
}

// Add Account form (Super Admin), for an email that has no CCCMS account yet:
//   POST /api/identity/accounts/clerk-lookup     { email } -> { email, matches, invitation, account }   (read only; nothing saved)
//   POST /api/identity/accounts/clerk-invitation { ...account fields } -> 201 { account, invitation: { sent, ... } }
//        409 CLERK_USER_EXISTS / CLERK_INVITATION_PENDING (details.status) when nothing was saved.
export const findClerkLoginByEmail = (email) => apiFetch(`${ACCOUNTS_API}/clerk-lookup`, { method: 'POST', body: { email } });
export const createAccountWithClerkInvitation = (body) => apiFetch(`${ACCOUNTS_API}/clerk-invitation`, { method: 'POST', body });

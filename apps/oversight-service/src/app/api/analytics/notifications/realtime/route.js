import { ROLES, json, requirePermission, route } from 'ccms-shared';
import { createSubscriberTokenRequest, subscriberChannels } from 'ccms-shared/realtime';

export const dynamic = 'force-dynamic';

// The bell's push connection. GET answers { enabled: true, token_request } (a short-lived Ably token request that can only SUBSCRIBE to this
// person's own channels, and the names of those channels) or { enabled: false } when push is off, not configured, or Ably cannot be reached: the bell then just polls.
// The Ably key never leaves the server. Super Admin, Office Head, Office Staff; the Executive has no bell (403).
const canRead = requirePermission([ROLES.SUPER_ADMIN, ROLES.OFFICE_HEAD, ROLES.OFFICE_STAFF]);
export const GET = route(async (request) => {
  const user = await canRead(request);
  let tokenRequest = null;
  try {
    tokenRequest = await createSubscriberTokenRequest(user);
  } catch {
    tokenRequest = null;
  }
  return json(tokenRequest ? { enabled: true, token_request: tokenRequest, channels: subscriberChannels(user) } : { enabled: false }, 200, { 'cache-control': 'private, no-store' });
});

import { AppError, Errors, createDbStore, createRateLimiter, requirePermission } from 'ccms-shared';
import { getDb } from '../../lib/data-source.js';
import { createIdentityClient } from './identity-client.js';

let authorizationClient;
export function setAuthorizationClient(value) { authorizationClient = value; }
const limiter = createRateLimiter({ store: createDbStore(getDb), failOpen: false });

export function requireTransactionWrite(roles, scope = 'campus') {
  const permission = requirePermission(roles, scope);
  return async (request) => {
    const user = await permission(request);
    let current;
    try { current = await (authorizationClient ?? createIdentityClient({ timeoutMs: 4000 })).authorizationOf(user.id); }
    catch { throw Errors.unavailable('Account authorization cannot be checked right now. Please try again.', 'ACCOUNT_AUTH_UNAVAILABLE'); }
    if (!current.active || current.role !== user.role ||
        String(current.office_id ?? '').toLowerCase() !== String(user.officeId ?? '').toLowerCase()) {
      throw Errors.forbidden('Your account access has changed. Please sign in again.', 'ACCOUNT_ACCESS_CHANGED');
    }
    let rate;
    try { rate = await limiter.check(`transaction-write:${user.id}`, { limit: 30, windowMs: 60000 }); }
    catch { throw Errors.unavailable('Transaction access cannot be checked right now.', 'WRITE_LIMIT_UNAVAILABLE'); }
    if (!rate.allowed) throw new AppError(429, 'RATE_LIMITED', 'Too many transaction changes. Please wait a minute and try again.');
    return user;
  };
}

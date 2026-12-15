import { Errors } from 'ccms-shared';
import { clerkSettings } from './clerk.js';
import { directorySettings, getUser } from './clerk-directory.js';
import { ClerkAccountLink } from './entities/index.js';

const unavailable = () => Errors.unavailable('Account authorization cannot be checked right now. Please try again.', 'ACCOUNT_AUTH_UNAVAILABLE');

/** Read one already-linked provider identity. No provider writes or cross-request cache. */
export async function providerAllowsAccount(db, accountId) {
  const link = await db.getRepository(ClerkAccountLink).findOneBy({ accountId });
  if (!link) return true; // Password-only accounts have no provider account to check.
  const settings = directorySettings();
  if (!settings.secretKey || !clerkSettings().issuer || link.clerkIssuer !== clerkSettings().issuer) throw unavailable();
  try {
    const user = await getUser({ ...settings, timeoutMs: 1000 }, link.clerkUserId);
    if (!user) return false;
    if (user.id !== link.clerkUserId || typeof user.banned !== 'boolean' || typeof user.locked !== 'boolean') throw unavailable();
    return !user.banned && !user.locked;
  } catch {
    throw unavailable(); // Never expose provider replies or fail open.
  }
}

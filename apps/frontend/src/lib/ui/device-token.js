// Service-First Ticketing: an anonymous, per-browser-installation token (not a secret, not an account, and never
// physical-device identity - clearing site data or using a different browser/profile starts a new one). Sent as
// a header on the public ticket request; the server hashes it before it ever reaches the database and uses the
// hash only to limit one active ticket per office per browser. There is no UI for it - the person never sees or
// manages it.
const STORAGE_KEY = 'ccms:queue:deviceToken';

/** Returns the stored token, creating and persisting one on first use. null if storage is unavailable. */
export function getOrCreateDeviceToken(storage = typeof window === 'undefined' ? null : window.localStorage) {
  if (!storage) return null;
  try {
    const existing = storage.getItem(STORAGE_KEY);
    if (existing) return existing;
    const token = typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `t-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    storage.setItem(STORAGE_KEY, token);
    return token;
  } catch {
    return null; // private mode, quota, or storage disabled - the ticket still works, just without this nicety
  }
}

// CC056: the calls behind My account and Settings > Roles and permissions.
import { apiFetch } from '../auth/session.js';
import { extraAccessKeys } from '../ui/access.js';
import { OFFICES_API } from './catalogue.js';
import { ME_API, MY_PASSWORD_API, PERMISSION_SWITCHES_API, SESSION_POLICY_API } from './identity.js';

export const getMe = (fetcher = apiFetch) => fetcher(ME_API);

/**
 * Cached GET /me (asked at most once a minute) so screens can read both extra_access and office-scoped switches.
 * UAT-01: only a successful answer is kept for that minute. A failed call (the 500 the handover reported) is
 * never cached as the answer, so it cannot hide a person's menu items or access for the rest of the minute once
 * the service has recovered - the very next caller inside that same minute gets a fresh attempt instead of the
 * remembered failure. Callers still in flight when it fails all see that one failure, exactly as before.
 */
let meCache = { at: 0, promise: null };
export function getCachedMe({ fetcher = apiFetch, now = Date.now, force = false } = {}) {
  if (!force && meCache.promise && now() - meCache.at < 60_000) return meCache.promise;
  const promise = getMe(fetcher).catch(() => null);
  const entry = { at: now(), promise };
  meCache = entry;
  promise.then((value) => {
    if (value === null && meCache === entry) meCache = { at: 0, promise: null };
  });
  return promise;
}

/** The permission keys of the extra access the signed-in person holds, asked at most once a minute (several screens need it). */
export function getExtraAccessKeys(options) {
  return getCachedMe(options).then(extraAccessKeys);
}

export const changeMyPassword = ({ current, next }, fetcher = apiFetch) =>
  fetcher(MY_PASSWORD_API, { method: 'PUT', body: { current_password: current, new_password: next } });

export const getSessionPolicy = (fetcher = apiFetch) => fetcher(SESSION_POLICY_API);

export const getPermissionSwitches = (fetcher = apiFetch) => fetcher(PERMISSION_SWITCHES_API);

/** `changes` is { KEY: boolean | { enabled, scope, office_ids } } for only the switches that changed. */
export const savePermissionSwitches = (changes, fetcher = apiFetch) => fetcher(PERMISSION_SWITCHES_API, { method: 'PUT', body: { switches: changes } });

/**
 * The name of the person's own office (the account only holds its id), read through the same GET /offices/:id
 * Office & Access Management uses - so this is always the official name shown there, including right after a
 * Super Admin reassigns it. GET /offices/:id answers `{ office: {...} }`, not the office itself. Empty when it
 * cannot be read (the caller tells a missing name apart from "no office assigned" or still loading).
 */
export async function getOfficeName(officeId, fetcher = apiFetch) {
  const data = await fetcher(`${OFFICES_API}/${encodeURIComponent(officeId)}`);
  return data?.office?.office_name ?? '';
}

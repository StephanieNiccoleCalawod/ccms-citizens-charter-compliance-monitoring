import { Errors, OPERATIONS_NOTICE_TYPES, isUuid } from 'ccms-shared';
/**
 * Operations asks Identity for two labels about the person who starts a transaction (CC046): their position and their display
 * name. Service key, a short timeout, no retry. Every failure (not configured, down, slow, unknown account, unreadable
 * answer) gives nothing, because these are labels and must never block a Start.
 */
const clean = (value, max) => {
  const text = typeof value === 'string' ? value.trim() : '';
  return text && text.length <= max ? text : null;
};

export function identityBaseUrl(env = process.env) {
  const raw = String(env.IDENTITY_URL ?? '').trim().replace(/\/+$/, '');
  if (!raw) return null;
  return raw.endsWith('/api') ? raw : `${raw}/api`;
}

export function createIdentityClient({ baseUrl = identityBaseUrl(), serviceKey = process.env.SERVICE_KEY, fetchImpl = fetch, timeoutMs = 2000 } = {}) {
  async function starterOf(accountId) {
    const none = { name: null, position: null };
    if (!baseUrl || !accountId) return none;
    try {
      const response = await fetchImpl(`${baseUrl}/internal/accounts/${encodeURIComponent(accountId)}`, {
        headers: { accept: 'application/json', 'x-service-key': serviceKey ?? '' },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!response.ok) return none;
      const payload = await response.json();
      return { name: clean(payload?.full_name, 200), position: clean(payload?.position, 100) };
    } catch {
      return none;
    }
  }
  return {
    /** { name, position }: each is a trimmed text or null. Never throws. */
    starterOf,
    async notificationRecipients({ officeId, accountId }) {
      const params = officeId ? { office_id: officeId, include_super_admin: 'true' } : { account_id: accountId };
      const down = () => Errors.unavailable('Notification recipients unavailable', 'RECIPIENTS_UNAVAILABLE');
      if (!baseUrl || !serviceKey || !isUuid(officeId ?? accountId) || (officeId && accountId)) throw down();
      try {
        const response = await fetchImpl(`${baseUrl}/internal/notification-recipients?${new URLSearchParams(params)}`, {
          headers: { accept: 'application/json', 'x-service-key': serviceKey },
          signal: AbortSignal.timeout(timeoutMs), cache: 'no-store', redirect: 'error',
        });
        if (!response.ok) throw down();
        const { items } = await response.json();
        if (!Array.isArray(items) || items.some((p) => !isUuid(p?.account_id) ||
            (accountId && p.account_id !== accountId) ||
            OPERATIONS_NOTICE_TYPES.some((type) => typeof p.email_enabled?.[type] !== 'boolean') ||
            !(p.email === null || typeof p.email === 'string'))) throw down();
        return items;
      } catch { throw down(); }
    },
    async authorizationOf(accountId) {
      const down = () => Errors.unavailable('Account authorization cannot be checked right now. Please try again.', 'ACCOUNT_AUTH_UNAVAILABLE');
      if (!baseUrl || !serviceKey || !isUuid(accountId)) throw down();
      let data;
      try {
        const response = await fetchImpl(`${baseUrl}/internal/accounts/${encodeURIComponent(accountId)}/authorization`, {
          headers: { accept: 'application/json', 'x-service-key': serviceKey },
          signal: AbortSignal.timeout(timeoutMs), cache: 'no-store', redirect: 'error',
        });
        if (!response.ok) throw down();
        data = await response.json();
      } catch { throw down(); }
      if (!data || typeof data.active !== 'boolean') throw down();
      if (!data.active) return { active: false };
      if (!['super_admin', 'executive', 'office_head', 'office_staff'].includes(data.role) ||
          !(data.office_id === null || isUuid(data.office_id)) || !Number.isFinite(Date.parse(data.changed_at))) throw down();
      if (['office_head', 'office_staff'].includes(data.role) && !data.office_id) throw down();
      return data;
    },
    async positionOf(accountId) {
      return (await starterOf(accountId)).position;
    },
  };
}

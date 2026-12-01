import { ROLES } from 'ccms-shared';

/**
 * #22: the per-staff KPI table needs the staff names, and an Office Head cannot read the accounts list (403). So the server adds
 * `staff_name` to each staff group. Names come from Identity (service key), never from the browser:
 *   - one office (Office Head, Office Staff, or an office chosen by the Super Admin): the ACTIVE Office Head and Office Staff of
 *     that office only, so a name of another office is never added;
 *   - all offices (Super Admin): one account lookup per staff id.
 * Only the name is added (no email, number or role). Identity down, or a person not found (for example no longer active): the group has
 * no `staff_name` and the screen keeps its fallback. It never fails the KPI answer.
 */
const MAX_LOOKUPS = 200;
const cleanName = (value) => (typeof value === 'string' && value.trim() && value.trim().length <= 200 ? value.trim() : null);

export async function withStaffNames(groups, { officeId = null, actor, env = process.env, fetchImpl = fetch } = {}) {
  const base = String(env.IDENTITY_URL ?? '').trim().replace(/\/+$/, '');
  if (!Array.isArray(groups) || !groups.length || !base || !env.SERVICE_KEY) return groups;
  if (actor?.role === ROLES.EXECUTIVE) return groups; // the Executive never sees staff
  const api = base.endsWith('/api') ? base : `${base}/api`;
  const get = async (path) => {
    const response = await fetchImpl(`${api}${path}`, { headers: { accept: 'application/json', 'x-service-key': env.SERVICE_KEY }, signal: AbortSignal.timeout(2000) });
    return response.ok ? response.json() : null;
  };
  const names = new Map();
  try {
    if (officeId) {
      const data = await get(`/internal/office-accounts?office_id=${encodeURIComponent(officeId)}`);
      for (const item of data?.items ?? []) { const name = cleanName(item.full_name); if (name) names.set(String(item.account_id), name); }
    } else {
      const ids = [...new Set(groups.map((g) => g.user_id).filter(Boolean))].slice(0, MAX_LOOKUPS);
      for (let i = 0; i < ids.length; i += 8) {
        await Promise.all(ids.slice(i, i + 8).map(async (id) => {
          try { const name = cleanName((await get(`/internal/accounts/${encodeURIComponent(id)}`))?.full_name); if (name) names.set(String(id), name); } catch { /* one missing name is fine */ }
        }));
      }
    }
  } catch { return groups; }
  return groups.map((g) => (names.has(String(g.user_id)) ? { ...g, staff_name: names.get(String(g.user_id)) } : g));
}

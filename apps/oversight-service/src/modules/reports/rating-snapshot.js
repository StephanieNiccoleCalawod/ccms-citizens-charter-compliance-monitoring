import { serviceApiBase } from 'ccms-shared';

// A failed rating lookup stays unavailable in this version. Transaction figures remain usable.
export async function reportRatingSnapshot({ officeId, serviceId, period, authorization, env = process.env, fetchImpl = fetch }) {
  const base = serviceApiBase(env.OPERATIONS_SERVICE_URL ?? env.OPERATIONS_URL);
  if (!base || !authorization) return null;
  const params = new URLSearchParams({ from: period.from, to: period.to });
  if (officeId) params.set('office_id', officeId);
  try {
    const response = await fetchImpl(`${base}/ratings/summary?${params}`, {
      headers: { authorization, accept: 'application/json' }, signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) return null;
    const data = await response.json();
    if (!Array.isArray(data.items) || !Number.isFinite(data.total_count)) return null;
    const selected = serviceId ? data.items.filter((r) => String(r.service_id).toLowerCase() === serviceId) : data.items;
    const items = selected.map(({ service_id, service_name, count, average }) => ({ service_id, service_name, count, average }));
    return {
      items, total_count: serviceId ? (items[0]?.count ?? 0) : data.total_count,
      average: serviceId ? (items[0]?.average ?? null) : data.average,
      calculations: serviceId ? selected[0]?.calculations : data.calculations,
    };
  } catch { return null; }
}

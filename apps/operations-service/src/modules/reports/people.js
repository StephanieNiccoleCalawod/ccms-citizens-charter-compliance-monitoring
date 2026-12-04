import { Errors, ROLES, isUuid, serviceApiBase, toManilaDate } from 'ccms-shared';
import { identityBaseUrl } from '../transaction/identity-client.js';
import { withCurrentAccountNames } from '../transaction/current-names.js';

const lower = (v) => typeof v === 'string' ? v.toLowerCase() : v;
const validDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v) && Number(v.slice(0, 4)) >= 1 && Number.isFinite(Date.parse(`${v}T00:00:00Z`)) &&
  new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;

const VALID_SCOPES = ['office', 'person', 'all_staff'];
const ALLOWED_PARAMS = ['scope', 'office_id', 'person_id', 'from', 'to', 'whole_office'];
const invalidRequest = () => Errors.validation('Select a valid scope, office, person and date range');

function parseAdminPeopleReport(params, from, to) {
  const scope = params.get('scope');
  if (!VALID_SCOPES.includes(scope)) throw invalidRequest();
  const hasWholeOffice = params.has('whole_office');
  const wholeOfficeValues = params.getAll('whole_office');
  const wholeOffice = wholeOfficeValues.length === 1 && wholeOfficeValues[0] === 'true';
  if (hasWholeOffice && !wholeOffice) throw invalidRequest();

  const hasOfficeId = params.has('office_id');
  const officeId = lower(params.get('office_id'));
  const personId = lower(params.get('person_id'));

  // Super Admin must pass an explicit target so a missing selection never silently broadens access.
  if (scope === 'office') {
    if (params.has('person_id')) throw invalidRequest();
    if (wholeOffice && !hasOfficeId) return { scope, officeId: null, personId: null, from, to };
    if (!hasWholeOffice && isUuid(officeId)) return { scope, officeId, personId: null, from, to };
    throw invalidRequest();
  }
  if (hasWholeOffice || !isUuid(officeId)) throw invalidRequest();
  if (scope === 'all_staff') {
    if (params.has('person_id')) throw invalidRequest();
    return { scope, officeId, personId: null, from, to };
  }
  if (!isUuid(personId)) throw invalidRequest();
  return { scope, officeId, personId, from, to };
}

function parseOfficePeopleReport(params, user, from, to) {
  const scope = params.get('scope') ?? (user.role === ROLES.OFFICE_STAFF ? 'person' : 'office');
  // An Office Head or Office Staff is always scoped to their own office (user.officeId, never absent).
  const officeId = lower(params.get('office_id') ?? user.officeId);
  const personId = lower(params.get('person_id') ?? (scope === 'person' && user.role === ROLES.OFFICE_STAFF ? user.id : null));
  if (!VALID_SCOPES.includes(scope) || !isUuid(officeId) ||
      (scope === 'person' && !isUuid(personId)) || (scope !== 'person' && params.has('person_id'))) {
    throw invalidRequest();
  }
  if (officeId !== lower(user.officeId)) throw Errors.forbidden();
  if (user.role === ROLES.OFFICE_STAFF && (scope !== 'person' || personId !== lower(user.id))) throw Errors.forbidden();
  return { scope, officeId, personId: scope === 'person' ? personId : null, from, to };
}

export function parsePeopleReport(params, user, now = new Date()) {
  if (![ROLES.SUPER_ADMIN, ROLES.OFFICE_HEAD, ROLES.OFFICE_STAFF].includes(user.role)) throw Errors.forbidden();
  if (params.has('whole_office') && user.role !== ROLES.SUPER_ADMIN) throw Errors.forbidden();
  const from = params.get('from') ?? toManilaDate(now), to = params.get('to') ?? from;
  if (validDate(from) && from > toManilaDate(now)) throw Errors.validation('Start date cannot be after today.', { from: 'Start date cannot be after today.' });
  if (validDate(to) && to > toManilaDate(now)) throw Errors.validation('End date cannot be after today.', { to: 'End date cannot be after today.' });
  if (!validDate(from) || !validDate(to) || from > to || [...params.keys()].some((k) => !ALLOWED_PARAMS.includes(k))) {
    throw invalidRequest();
  }
  return user.role === ROLES.SUPER_ADMIN
    ? parseAdminPeopleReport(params, from, to)
    : parseOfficePeopleReport(params, user, from, to);
}

export async function fetchOfficePeople(officeId, { fetcher = fetch } = {}) {
  try {
    const base = identityBaseUrl();
    if (!base || !process.env.SERVICE_KEY) throw new Error('Identity not configured');
    const r = await fetcher(`${base}/internal/office-accounts?${officeId ? `office_id=${encodeURIComponent(officeId)}` : 'all_offices=true'}`, {
      headers: { accept: 'application/json', 'x-service-key': process.env.SERVICE_KEY }, signal: AbortSignal.timeout(5000),
    });
    if (!r.ok) throw new Error('Identity unavailable');
    const { items } = await r.json();
    if (!Array.isArray(items) || !items.every((p) => isUuid(p.account_id) && typeof p.full_name === 'string' &&
        [ROLES.OFFICE_HEAD, ROLES.OFFICE_STAFF].includes(p.role))) throw new Error('Invalid roster');
    return items;
  } catch { throw Errors.unavailable('Current office membership could not be verified. Please try again.', 'REPORT_MEMBERSHIP_UNAVAILABLE'); }
}

// S8-54: complaints that name a transaction's tracking number, counted by Oversight (it owns complaints). Any failure or no setting gives
// null, so the report says "not available" and never shows a made-up zero.
export async function fetchComplaintCounts(officeId, { env = process.env, fetcher = fetch } = {}) {
  const base = serviceApiBase(env.OVERSIGHT_SERVICE_URL);
  if (!base || !env.SERVICE_KEY) return null;
  try {
    const query = officeId ? `?office_id=${encodeURIComponent(officeId)}` : '';
    const r = await fetcher(`${base}/internal/complaint-links${query}`, {
      headers: { accept: 'application/json', 'x-service-key': env.SERVICE_KEY }, signal: AbortSignal.timeout(5000) });
    if (!r.ok) return null;
    const { items } = await r.json();
    if (!Array.isArray(items) || !items.every((i) => typeof i.tracking_no === 'string' && Number.isInteger(i.count))) return null;
    return new Map(items.map((i) => [i.tracking_no.toUpperCase(), i.count]));
  } catch { return null; }
}

/** Sum complaint counts per person: transactions in the report's own scope (same filters and seeded rule), keyed like the main query. */
export const PEOPLE_COMPLAINT_SQL = `SELECT t.started_by, upper(t.tracking_no) AS tracking_no
  FROM transactions t
  WHERE ($1::uuid IS NULL OR t.office_id=$1) AND t.started_at >= $2::timestamptz AND t.started_at < $3::timestamptz
    AND ($4::uuid IS NULL OR t.started_by=$4) AND upper(t.tracking_no)=ANY($5::text[])
    AND NOT (EXISTS (SELECT 1 FROM seeded_transactions s WHERE s.transaction_id=t.transaction_id)
      OR (t.tracking_no ~ '-9[0-9]{3}$' AND right(t.tracking_no,4) <> '9000'))`;

// office_id ($1) is null only for a Super Admin's all-offices "Whole office" report (S8-6x): every office's
// transactions count then, instead of just one.
export const PEOPLE_REPORT_SQL = `WITH scoped AS (
  SELECT t.started_by, t.status, t.is_compliant, t.variance_minutes, t.elapsed_working_minutes, t.held_minutes, r.stars,
    (EXISTS (SELECT 1 FROM seeded_transactions s WHERE s.transaction_id=t.transaction_id)
      OR (t.tracking_no ~ '-9[0-9]{3}$' AND right(t.tracking_no,4) <> '9000')) AS seeded
  FROM transactions t LEFT JOIN service_ratings r ON r.transaction_id=t.transaction_id
  WHERE ($1::uuid IS NULL OR t.office_id=$1) AND t.started_at >= $2::timestamptz AND t.started_at < $3::timestamptz
    AND ($4::uuid IS NULL OR t.started_by=$4)
), eligible AS (
  SELECT *, CASE WHEN $5::uuid[] IS NULL OR started_by=ANY($5) THEN started_by ELSE NULL END AS person_key
  FROM scoped WHERE NOT seeded
)
SELECT GROUPING(person_key)=1 AS is_total, person_key AS person_id,
  count(*)::int AS handled,
  count(*) FILTER (WHERE status='COMPLETED')::int AS completed,
  count(*) FILTER (WHERE status='COMPLETED' AND is_compliant IS NOT NULL)::int AS measured_completed,
  count(*) FILTER (WHERE status='COMPLETED' AND is_compliant=true)::int AS on_time,
  count(*) FILTER (WHERE status='COMPLETED' AND is_compliant=true AND variance_minutes < 0)::int AS early,
  count(*) FILTER (WHERE status='COMPLETED' AND is_compliant=false)::int AS late,
  count(*) FILTER (WHERE status='AUTO_CLOSED')::int AS auto_closed,
  count(*) FILTER (WHERE status='CANCELLED')::int AS cancelled,
  count(*) FILTER (WHERE status IN ('IN_PROGRESS','ON_HOLD'))::int AS open,
  percentile_cont(0.5) WITHIN GROUP (ORDER BY elapsed_working_minutes)
    FILTER (WHERE status='COMPLETED' AND elapsed_working_minutes IS NOT NULL) AS median_working_minutes,
  COALESCE(sum(held_minutes),0)::bigint AS paused_minutes,
  count(stars)::int AS rating_count, sum(stars)::int AS rating_sum,
  (SELECT count(*)::int FROM scoped WHERE seeded) AS excluded_seed_count
FROM eligible GROUP BY GROUPING SETS ((),(person_key))`;

function metrics(row = {}, linkedComplaints = null) {
  const counts = ['handled', 'completed', 'measured_completed', 'on_time', 'early', 'late', 'auto_closed', 'cancelled', 'open', 'paused_minutes', 'rating_count'];
  const result = Object.fromEntries(counts.map((k) => [k, Number(row[k] ?? 0)]));
  return { ...result, on_time_percent: result.measured_completed ? Math.round(10000 * result.on_time / result.measured_completed) / 100 : null,
    early_percent: result.measured_completed ? Math.round(1000 * result.early / result.measured_completed) / 10 : null,
    median_working_minutes: row.median_working_minutes == null ? null : Number(row.median_working_minutes),
    rating_average: result.rating_count ? Number(row.rating_sum) / result.rating_count : null, linked_complaints: linkedComplaints };
}

// BE Dev 1 source data. Oversight owns composing, publishing and freezing the final reports.
export async function readPeopleReport(db, user, params, { now = new Date(), roster = fetchOfficePeople, complaintCounts = fetchComplaintCounts, identity } = {}) {
  const q = parsePeopleReport(params, user, now);
  const people = user.role === ROLES.OFFICE_STAFF
    ? [{ account_id: user.id, full_name: user.fullName ?? null }]
    : await roster(q.officeId);
  const names = new Map(people.map((p) => [lower(p.account_id), p.full_name]));
  // Each person's office from the roster (Identity sends it), so the all-offices scope can show an Office column.
  // A single-office report's people all belong to that office.
  const offices = new Map(people.map((p) => [lower(p.account_id), lower(p.office_id) || q.officeId || lower(user.officeId) || null]));
  if (user.role === ROLES.OFFICE_HEAD && q.scope === 'person' && q.personId !== lower(user.id) && !names.has(q.personId)) throw Errors.forbidden();
  if (user.role === ROLES.OFFICE_HEAD && !names.has(lower(user.id))) names.set(lower(user.id), user.fullName ?? null);
  const officeOf = (id) => offices.get(lower(id)) ?? q.officeId ?? lower(user.officeId) ?? null;
  // Multi-person totals retain historical work in an anonymous bucket, including for Super Admin.
  const allowed = user.role === ROLES.OFFICE_HEAD || q.scope !== 'person' ? [...names.keys()] : null;
  const end = new Date(`${q.to}T00:00:00+08:00`); end.setUTCDate(end.getUTCDate() + 1);
  const rows = await db.query(PEOPLE_REPORT_SQL, [q.officeId, `${q.from}T00:00:00+08:00`, end.toISOString(), q.personId, allowed]);
  const total = rows.find((r) => r.is_total) ?? {};
  // S8-54: complaints linked by tracking number. null (not 0) when Oversight cannot be asked.
  const counts = await complaintCounts(q.officeId);
  let byPerson = null; let totalComplaints = null;
  if (counts) {
    byPerson = new Map(); totalComplaints = 0;
    if (counts.size) {
      const linked = await db.query(PEOPLE_COMPLAINT_SQL, [q.officeId, `${q.from}T00:00:00+08:00`, end.toISOString(), q.personId, [...counts.keys()]]);
      for (const t of linked) {
        const n = counts.get(t.tracking_no) ?? 0;
        totalComplaints += n;
        const key = allowed && !allowed.includes(lower(t.started_by)) ? null : lower(t.started_by);
        byPerson.set(key, (byPerson.get(key) ?? 0) + n);
      }
    }
  }
  const complaintsOf = (id) => (byPerson ? byPerson.get(id ?? null) ?? 0 : null);
  const items = rows.filter((r) => !r.is_total && (q.scope === 'person'
    ? lower(r.person_id) === q.personId
    : r.person_id === null || names.has(lower(r.person_id)))).map((r) => ({ person_id: r.person_id,
    person_name: r.person_id ? names.get(lower(r.person_id)) ?? null : 'Other or former handlers', ...metrics(r, complaintsOf(r.person_id ? lower(r.person_id) : null)) }));
  if (q.scope !== 'person') for (const [id, name] of names) {
    if (!items.some((p) => lower(p.person_id) === id)) items.push({ person_id: id, person_name: name, ...metrics({}, complaintsOf(id)) });
  }
  if (q.scope === 'person' && !items.length) items.push({ person_id: q.personId, person_name: names.get(q.personId) ?? null, ...metrics({}, complaintsOf(q.personId)) });
  for (const item of items) item.office_id = officeOf(item.person_id);
  // All offices: by office, then person (the screen orders by office name, which only Core knows); one office: by person.
  // The anonymous "Other or former handlers" row comes last.
  items.sort((a, b) => (a.person_id === null) - (b.person_id === null) || (q.officeId ? 0 : String(a.office_id ?? '').localeCompare(String(b.office_id ?? '')))
    || String(a.person_name ?? '').localeCompare(String(b.person_name ?? '')) || String(a.person_id ?? '').localeCompare(String(b.person_id ?? '')));
  return { scope: q.scope, office_id: q.officeId, person_id: q.personId, from: q.from, to: q.to, generated_at: now.toISOString(),
    totals: metrics(total, totalComplaints), items: await withCurrentAccountNames(items, { identity, idField: 'person_id', nameField: 'person_name' }), excluded_seed_count: Number(total.excluded_seed_count ?? 0),
    note: 'Sample transactions are excluded from these figures.',
    basis: 'Transactions received in the selected Manila start-date period, attributed to the person who started them. Paused minutes are recorded periods spent waiting for the client that have ended.',
    attribution: { person: 'started_by', ratings: 'Service ratings linked to handled transactions; not a rating of the staff member.',
      complaints: counts ? 'Complaints that name the tracking number of a transaction the person started (counted by Oversight).' : 'Complaint counts are not available right now.' } };
}

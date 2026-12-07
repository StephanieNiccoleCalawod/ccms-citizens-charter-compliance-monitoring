// UAT-05: the detail report of one service: every completed transaction, then the average per month.
import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';
import { after, before, beforeEach, describe, it } from 'node:test';
import { GET as detailRoute } from '../src/app/api/reports/service-detail/route.js';
import { getKpis } from '../src/modules/analytics/kpi.js';
import { buildDetailRows, buildMonthly, getServiceDetail, hoursAndMinutes, serviceDetailToCsv } from '../src/modules/reports/service-detail.js';
import { setNamesProvider } from '../src/modules/reports/names.js';
import { OFFICE_A, OFFICE_B, USERS, call, req, setupTestEnv, tokens } from './helpers.js';

const SVC = '11111111-1111-4111-8111-111111111111';
const SVC2 = '22222222-2222-4222-8222-222222222222';
const range = '&period=custom&from=2026-07-01&to=2026-09-30';

const raw = (over = {}) => ({
  tracking_no: 'PUP-1', started_at: '2026-08-03T01:00:00Z', ended_at: '2026-08-03T03:00:00Z', status: 'COMPLETED',
  is_compliant: true, variance_minutes: 0, elapsed_working_minutes: 100, ...over,
});

describe('UAT-05 rows and months (pure)', () => {
  it('result: early is on time with a negative variance; late; pending', () => {
    const rows = buildDetailRows([raw({ variance_minutes: -20 }), raw({ variance_minutes: 0 }), raw({ is_compliant: false, variance_minutes: 10 }), raw({ is_compliant: null })]);
    assert.deepEqual(rows.map((r) => r.result), ['EARLY', 'ON_TIME', 'LATE', 'PENDING']);
    assert.equal(rows[3].working_minutes, null);
    assert.equal(rows[0].limit_minutes, 120);
  });
  it('Manila times; no fixed hours-per-day: days only for a service whose standard is in days, using its own limit', () => {
    const [hours] = buildDetailRows([raw({ elapsed_working_minutes: 720, started_at: '2026-08-03T00:30:00Z', standard_hours: 2 })]);
    assert.equal(hours.started_manila, '2026-08-03 08:30');
    assert.equal(hours.working_days, null);
    // standard 3 days, limit 1440 working minutes (480 a day): 720 minutes = 1.5 days
    const [days] = buildDetailRows([raw({ elapsed_working_minutes: 720, variance_minutes: -720, standard_days: 3 })]);
    assert.equal(days.limit_minutes, 1440);
    assert.equal(days.working_days, 1.5);
    // a different office day length gives a different answer for the same minutes (no invented conversion)
    const [short] = buildDetailRows([raw({ elapsed_working_minutes: 720, variance_minutes: -360, standard_days: 2 })]); // limit 1080, 540 a day
    assert.equal(short.working_days, 1.3);
  });
  it('hours and minutes for the monthly average', () => {
    assert.deepEqual(hoursAndMinutes(150), { hours: 2, minutes: 30 });
    assert.deepEqual(hoursAndMinutes(45.4), { hours: 0, minutes: 45 });
    assert.equal(hoursAndMinutes(null), null);
  });
  it('months and the overall line carry hours and minutes, and days only for a day-standard service', () => {
    const rowsH = buildDetailRows([raw({ elapsed_working_minutes: 150, standard_hours: 4 })]);
    const h = buildMonthly(rowsH, { from: '2026-08-01', to: '2026-08-31' });
    assert.deepEqual(h.overall.average_hours_minutes, { hours: 2, minutes: 30 });
    assert.equal(h.overall.average_days, null);
    const rowsD = buildDetailRows([raw({ elapsed_working_minutes: 480, variance_minutes: -480, standard_days: 2 })]);
    assert.equal(buildMonthly(rowsD, { from: '2026-08-01', to: '2026-08-31' }).overall.average_days, 1);
  });
  it('an empty month is a line of zeros, and the monthly averages weigh up to the overall average', () => {
    const rows = buildDetailRows([
      raw({ ended_at: '2026-07-10T03:00:00Z', elapsed_working_minutes: 100 }), raw({ ended_at: '2026-07-11T03:00:00Z', elapsed_working_minutes: 200 }),
      raw({ ended_at: '2026-09-10T03:00:00Z', elapsed_working_minutes: 60 }),
    ]);
    const { months, overall } = buildMonthly(rows, { from: '2026-07-01', to: '2026-09-30' });
    assert.deepEqual(months.map((m) => [m.month, m.transactions, m.average_minutes]), [['2026-07', 2, 150], ['2026-08', 0, null], ['2026-09', 1, 60]]);
    const weighted = months.reduce((s, m) => s + (m.average_minutes ?? 0) * m.measured, 0) / months.reduce((s, m) => s + m.measured, 0);
    assert.ok(Math.abs(weighted - overall.average_minutes) <= 0.1);
  });
  it('a service with no transactions: no rows, zero months, no average', () => {
    const { months, overall } = buildMonthly([], { from: '2026-07-01', to: '2026-08-31' });
    assert.equal(months.length, 2);
    assert.equal(overall.transactions, 0); assert.equal(overall.average_minutes, null);
  });
  it('the month list uses the Manila month of the end time', () => {
    const rows = buildDetailRows([raw({ ended_at: '2026-07-31T17:00:00Z' })]); // 2026-08-01 01:00 Manila
    assert.equal(buildMonthly(rows, { from: '2026-07-01', to: '2026-08-31' }).months[1].transactions, 1);
  });
});

describe('UAT-05 route', () => {
  let env;
  before(async () => {
    env = await setupTestEnv();
    setNamesProvider(async () => ({ officeName: 'Registrar', services: new Map([[SVC, 'Transcript of Records']]) }));
  });
  after(async () => { setNamesProvider(null); await env?.teardown(); });
  beforeEach(async () => { await env.ds.query('DELETE FROM analytics_transactions'); });

  async function seed(list) {
    for (const [i, r] of list.entries()) {
      await env.ds.query(
        `INSERT INTO analytics_transactions (transaction_id, tracking_no, office_id, service_id, service_code, classification, client_type, standard_days, standard_hours, standard_minutes,
           started_at, ended_at, status, elapsed_working_minutes, is_compliant, variance_minutes, held_minutes, is_backdated, started_outside_hours, registry_status, started_by_user_id, event_version, is_seeded, received_at)
         VALUES ($1,$2,$3,$4,'S','SIMPLE','STUDENT',0,2,0,$5,$6,$7,$8,$9,$10,0,false,false,'NONE',$11,1,false,now())`,
        [randomUUID(), r.tracking_no ?? `PUP-${i}`, r.office_id ?? OFFICE_A, r.service_id ?? SVC, r.started_at ?? '2026-08-03T01:00:00Z', r.ended_at ?? '2026-08-03T03:00:00Z',
          r.status ?? 'COMPLETED', r.elapsed_working_minutes ?? 100, r.is_compliant ?? true, r.variance_minutes ?? -20, randomUUID()],
      );
    }
  }
  const url = (extra = '') => `/reports/service-detail?office_id=${OFFICE_A}&service_id=${SVC}${extra}`;
  const get = (token, path) => call(detailRoute, req('GET', path, { token }));
  const fixture = () => seed([
    { tracking_no: 'PUP-JUL', ended_at: '2026-07-15T03:00:00Z', started_at: '2026-07-14T03:00:00Z', elapsed_working_minutes: 90, variance_minutes: -30 },
    { tracking_no: 'PUP-AUG1', ended_at: '2026-08-10T03:00:00Z', elapsed_working_minutes: 130, is_compliant: false, variance_minutes: 10 },
    { tracking_no: 'PUP-AUG2', ended_at: '2026-08-20T03:00:00Z', elapsed_working_minutes: 120, variance_minutes: 0 },
    { tracking_no: 'PUP-OTHER-SVC', service_id: SVC2, ended_at: '2026-08-10T03:00:00Z' },
    { tracking_no: 'PUP-OTHER-OFFICE', office_id: OFFICE_B, ended_at: '2026-08-10T03:00:00Z' },
    { tracking_no: 'PUP-CANCELLED', status: 'CANCELLED', ended_at: '2026-08-10T03:00:00Z' },
    { tracking_no: 'PUP-OUTSIDE', ended_at: '2026-10-10T03:00:00Z' },
  ]);

  it('lists only this office, service and period, with the header, rows and months', async () => {
    await fixture();
    const { status, body } = await get(tokens.officeHeadA, url(range));
    assert.equal(status, 200);
    assert.deepEqual(body.transactions.map((t) => t.tracking_no), ['PUP-JUL', 'PUP-AUG1', 'PUP-AUG2']);
    assert.deepEqual(body.transactions.map((t) => t.result), ['EARLY', 'LATE', 'ON_TIME']);
    assert.equal(body.header.office_name, 'Registrar');
    assert.equal(body.header.service_name, 'Transcript of Records');
    assert.equal(body.header.from, '2026-07-01');
    assert.deepEqual(body.monthly.map((m) => [m.month, m.transactions]), [['2026-07', 1], ['2026-08', 2], ['2026-09', 0]]);
    assert.equal(body.overall.average_minutes, 113.3);
  });

  it('caps the current month before querying and exporting', async () => {
    await seed([
      { tracking_no: 'BEFORE', started_at: '2026-12-04T14:00:00Z', ended_at: '2026-12-04T15:59:00Z' },
      { tracking_no: 'AFTER', started_at: '2026-12-04T16:00:00Z', ended_at: '2026-12-04T16:01:00Z' },
    ]);
    const actor = { id: USERS.headA, role: 'office_head', officeId: OFFICE_A };
    const params = new URLSearchParams({ office_id: OFFICE_A, service_id: SVC, months: '1' });
    const report = await getServiceDetail(env.ds, actor, params, { now: new Date('2026-12-04T12:00:00Z') });
    assert.equal(report.header.to, '2026-12-04');
    assert.deepEqual(report.transactions.map((item) => item.tracking_no), ['BEFORE']);
    assert.match(serviceDetailToCsv(report), /12\/04\/2026/);
  });

  it('matches the indicator API and the transaction list for the same service and period', async () => {
    await fixture();
    const { body } = await get(tokens.superAdmin, url(range));
    const kpi = await getKpis(env.ds, { id: USERS.adminId, role: 'super_admin', officeId: null },
      { period: 'custom', from: '2026-07-01', to: '2026-09-30', office_id: OFFICE_A, service_id: SVC });
    assert.equal(body.overall.average_minutes, kpi.totals.time.average_minutes);
    assert.equal(body.overall.transactions, kpi.totals.outcomes.completed);
    assert.equal(body.overall.late, kpi.totals.results.late_total);
    assert.equal(body.overall.on_time, kpi.totals.results.on_time);
    assert.equal(body.overall.early, kpi.totals.early.count);
  });

  it('a service with no transactions, and an empty month, are shown without an error', async () => {
    const { status, body } = await get(tokens.officeHeadA, url(range));
    assert.equal(status, 200);
    assert.deepEqual(body.transactions, []);
    assert.equal(body.monthly.length, 3);
    assert.equal(body.overall.average_minutes, null);
  });

  it('months=3 gives the last three calendar months, and a bad value is a 400', async () => {
    const ok = await get(tokens.officeHeadA, url('&months=3'));
    assert.equal(ok.status, 200);
    assert.equal(ok.body.monthly.length, 3);
    assert.equal(ok.body.header.period_label, 'Last 3 months');
    for (const bad of ['2', '12', 'x']) assert.equal((await get(tokens.officeHeadA, url(`&months=${bad}`))).status, 400, bad);
  });

  it('access: Office Head own office, Super Admin any office; Staff and Executive 403; another office 403; no token 401', async () => {
    await fixture();
    assert.equal((await get(tokens.superAdmin, url(range))).status, 200);
    assert.equal((await get(tokens.officeHeadA, `/reports/service-detail?office_id=${OFFICE_B}&service_id=${SVC}${range}`)).status, 403);
    assert.equal((await get(tokens.officeStaffA, url(range))).status, 403);
    assert.equal((await get(tokens.executive, url(range))).status, 403);
    assert.equal((await get(null, url(range))).status, 401);
    assert.equal((await get(tokens.officeHeadA, `/reports/service-detail?service_id=${SVC}${range}`)).status, 200, 'the Office Head office is the default');
  });

  it('bad input is a 400', async () => {
    assert.equal((await get(tokens.officeHeadA, `/reports/service-detail?office_id=${OFFICE_A}${range}`)).status, 400);
    assert.equal((await get(tokens.officeHeadA, `/reports/service-detail?office_id=${OFFICE_A}&service_id=nope${range}`)).status, 400);
    assert.equal((await get(tokens.officeHeadA, url('&period=custom&from=2026-09-01&to=2026-07-01'))).status, 400);
  });

  it('no client names or other personal fields in the answer', async () => {
    await fixture();
    const { body } = await get(tokens.officeHeadA, url(range));
    const keys = new Set(body.transactions.flatMap((t) => Object.keys(t)));
    assert.deepEqual([...keys].sort(), ['ended_at', 'ended_manila', 'limit_minutes', 'result', 'result_label', 'started_at', 'started_manila', 'tracking_no', 'working_days', 'working_minutes'].sort());
  });

  it('the notes explain the rows, the months and the overall average', async () => {
    const { body } = await get(tokens.officeHeadA, url(range));
    for (const key of ['transactions', 'monthly', 'overall']) {
      assert.ok(body.calculations[key].what_it_shows && body.calculations[key].how_it_is_computed.length >= 2 && body.calculations[key].data_used, key);
    }
  });

  it('Core being down does not stop the report; the names are empty', async () => {
    setNamesProvider(async () => { throw new Error('down'); });
    try {
      const { status, body } = await get(tokens.officeHeadA, url(range));
      assert.equal(status, 200);
      assert.equal(body.header.service_name, null);
    } finally {
      setNamesProvider(async () => ({ officeName: 'Registrar', services: new Map([[SVC, 'Transcript of Records']]) }));
    }
  });

  it('CSV: a header block, the rows, the months; formula-looking text is neutralised', async () => {
    await fixture();
    const response = await detailRoute(req('GET', url(`${range}&format=csv`), { token: tokens.officeHeadA }));
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /text\/csv/);
    assert.match(response.headers.get('content-disposition'), /CCCMS_ServiceDetail_Transcript_of_Records_\d{8}\.csv/);
    const bytes = Buffer.from(await response.arrayBuffer());
    assert.deepEqual([...bytes.subarray(0, 3)], [0xef, 0xbb, 0xbf], 'UTF-8 byte-order mark');
    const text = bytes.toString('utf8');
    assert.match(text, /Service,Transcript of Records/);
    assert.match(text, /Tracking number,Time in/);
    assert.equal(text.includes('Transaction number'), false);
    assert.match(text, /PUP-AUG1,2026-08-03 09:00,2026-08-10 11:00,130,/);
    assert.match(text, /All months,3,2,1,1,113\.3,1 h 53 min,/);
    const withStandard = await get(tokens.officeHeadA, url(range));
    assert.deepEqual(withStandard.body.header.standard, { unit: 'hours', days: 0, hours: 2, minutes: 0 });
    const evil = serviceDetailToCsv({ header: { office_name: '=HYPERLINK("x")', service_name: '+cmd', period_label: null, from: '2026-07-01', to: '2026-07-31', generated_at: '2026-08-01T00:00:00Z', time_basis: 'x' }, transactions: [], monthly: [], overall: {} });
    assert.match(evil, /'=HYPERLINK/); assert.match(evil, /'\+cmd/);
  });
});

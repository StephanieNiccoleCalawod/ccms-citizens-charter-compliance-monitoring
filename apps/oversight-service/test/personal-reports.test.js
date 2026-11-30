// Office Staff personal reports are distinct from official office reports: generated figures are saved as a draft,
// then that frozen draft is uploaded (published) without accepting a browser-supplied file or figures.
import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { after, before, beforeEach, describe, it } from 'node:test';
import { ROLES } from 'ccms-shared';
import { GET as personalListRoute, POST as personalCreateRoute } from '../src/app/api/reports/personal/route.js';
import { GET as personalOneRoute } from '../src/app/api/reports/personal/[id]/route.js';
import { POST as personalUploadRoute } from '../src/app/api/reports/personal/[id]/upload/route.js';
import { parsePersonalReportPeriod, readPersonalSnapshot } from '../src/modules/reports/personal-reports.js';
import { OFFICE_A, USERS, call, grantState, req, roleUrl, setupTestEnv, switchState, tokens } from './helpers.js';

let env;
const actor = { id: USERS.staffA, officeId: OFFICE_A, role: ROLES.OFFICE_STAFF, fullName: 'Renalyn Beta' };
const PERIOD = { from: '2026-11-01', to: '2026-11-30' };

function operationsReport({ personId = actor.id, officeId = actor.officeId, from = PERIOD.from, to = PERIOD.to } = {}) {
  return {
    scope: 'person', office_id: officeId, person_id: personId, from, to, generated_at: '2026-11-30T10:00:00.000Z',
    totals: { handled: 2 },
    items: [{ person_id: personId, person_name: 'Renalyn Beta', handled: 2, on_time: 2, late: 0, median_working_minutes: 14, paused_minutes: 0, auto_closed: 0, cancelled: 0, open: 0, rating_count: 0, rating_average: null, linked_complaints: null }],
  };
}

async function withOperations(task) {
  const previousUrl = process.env.OPERATIONS_SERVICE_URL;
  const realFetch = globalThis.fetch;
  const calls = [];
  process.env.OPERATIONS_SERVICE_URL = 'http://operations.test/api';
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    return { ok: true, status: 200, json: async () => operationsReport() };
  };
  try { return await task(calls); } finally {
    globalThis.fetch = realFetch;
    if (previousUrl === undefined) delete process.env.OPERATIONS_SERVICE_URL;
    else process.env.OPERATIONS_SERVICE_URL = previousUrl;
  }
}

const list = (token, query = '') => call(personalListRoute, req('GET', `/reports/personal${query}`, { token }));
const create = (token, body = PERIOD) => call(personalCreateRoute, req('POST', '/reports/personal', { token, body }));
const one = (token, id) => call(personalOneRoute, req('GET', `/reports/personal/${id}`, { token }), { params: { id } });
const upload = (token, id, body = { confirm: true }) => call(personalUploadRoute, req('POST', `/reports/personal/${id}/upload`, { token, body }), { params: { id } });

before(async () => { env = await setupTestEnv(); });
after(async () => env?.teardown());
beforeEach(async () => {
  await env.ds.query('DELETE FROM audit_log');
  await env.ds.query('DELETE FROM personal_reports');
  grantState.length = 0;
  switchState.STAFF_VIEW_REPORTS = false;
});

describe('personal report routes', () => {
  it('requires report access before an Office Staff member can create or list personal reports', async () => {
    let called = false;
    const realFetch = globalThis.fetch;
    globalThis.fetch = async () => { called = true; return { ok: true, status: 200, json: async () => operationsReport() }; };
    try {
      assert.equal((await create(tokens.officeStaffA)).status, 403);
      assert.equal((await list(tokens.officeStaffA)).status, 403);
      grantState.push({ accountId: USERS.staffA, officeId: OFFICE_A, key: 'EXPORT_CSV' });
      assert.equal((await create(tokens.officeStaffA)).status, 403, 'a CSV-only grant cannot create a personal report');
      assert.equal(called, false, 'Operations is not called for a denied request');
    } finally { globalThis.fetch = realFetch; }
  });

  it('saves only the caller\'s server-generated snapshot as a draft, lists it, and uploads that same snapshot', async () => {
    grantState.push({ accountId: USERS.staffA, officeId: OFFICE_A, key: 'REPORTS_PER_PERSON' });
    await withOperations(async (calls) => {
      const made = await create(tokens.officeStaffA);
      assert.equal(made.status, 201);
      assert.equal(made.body.status, 'DRAFT');
      assert.equal(made.body.person_id, USERS.staffA);
      assert.equal(made.body.office_id, OFFICE_A);
      assert.deepEqual(made.body.report.items.map((item) => item.person_id), [USERS.staffA]);
      assert.equal(calls.length, 1);
      const upstream = new URL(calls[0].url);
      assert.equal(upstream.pathname, '/api/reports/people');
      assert.deepEqual(Object.fromEntries(upstream.searchParams), { scope: 'person', office_id: OFFICE_A, person_id: USERS.staffA, ...PERIOD });
      assert.equal(calls[0].init.headers.authorization, `Bearer ${tokens.officeStaffA}`);

      const listed = await list(tokens.officeStaffA, '?status=DRAFT');
      assert.equal(listed.status, 200);
      assert.equal(listed.body.total, 1);
      assert.ok(!('report' in listed.body.items[0]), 'the table list does not carry a large figures snapshot');

      const opened = await one(tokens.officeStaffA, made.body.report_id);
      assert.equal(opened.status, 200);
      assert.deepEqual(opened.body.report, made.body.report);
      assert.equal((await upload(tokens.officeStaffA, made.body.report_id, { confirm: false })).status, 400);

      const published = await upload(tokens.officeStaffA, made.body.report_id);
      assert.equal(published.status, 200);
      assert.equal(published.body.status, 'PUBLISHED');
      assert.ok(published.body.published_at);
      assert.deepEqual(published.body.report, made.body.report, 'Upload publishes the generated draft rather than generating new figures');
      const audit = (await env.ds.query("SELECT before_value, after_value FROM audit_log WHERE action = 'PERSONAL_REPORT_PUBLISHED'"))[0];
      assert.deepEqual(audit.before_value, { status: 'DRAFT' });
      assert.deepEqual(audit.after_value, { status: 'PUBLISHED', ...PERIOD });
      assert.equal((await upload(tokens.officeStaffA, made.body.report_id)).status, 409);
      const duplicatePeriod = await create(tokens.officeStaffA);
      assert.equal(duplicatePeriod.status, 409);
      assert.equal(duplicatePeriod.body.error.code, 'PERSONAL_REPORT_ALREADY_PUBLISHED');
    });
  });

  it('never accepts a forged or mismatched Operations response', async () => {
    await assert.rejects(
      readPersonalSnapshot(actor, PERIOD, {
        authorization: 'Bearer test', env: { OPERATIONS_SERVICE_URL: 'http://operations.test/api' },
        fetchImpl: async () => ({ ok: true, status: 200, json: async () => operationsReport({ personId: randomUUID() }) }),
      }),
      (error) => error.status === 503 && error.code === 'OPERATIONS_UNAVAILABLE',
    );
  });
});

describe('personal report data rules', () => {
  it('validates date ranges before reading Operations', () => {
    assert.deepEqual(parsePersonalReportPeriod(PERIOD), PERIOD);
    assert.throws(() => parsePersonalReportPeriod({ from: '2026-11-31', to: '2026-12-01' }), (error) => error.status === 400 && Boolean(error.details.from));
    assert.throws(() => parsePersonalReportPeriod({ from: PERIOD.to, to: PERIOD.from }), (error) => error.status === 400 && Boolean(error.details.to));
  });

  it('database rules keep the draft/upload lifecycle and runtime grants intact', async () => {
    await assert.rejects(
      env.ds.query(`INSERT INTO personal_reports (report_id, office_id, person_id, period_from, period_to, status, figures, published_at)
        VALUES ($1, $2, $3, $4, $5, 'DRAFT', '{}'::jsonb, now())`, [randomUUID(), OFFICE_A, USERS.staffA, PERIOD.from, PERIOD.to]),
      (error) => error.code === '23514',
    );
    const as = async (url, sql) => {
      const client = new pg.Client({ connectionString: url });
      await client.connect();
      try { await client.query('BEGIN'); return await client.query(sql); } finally { await client.query('ROLLBACK').catch(() => {}); await client.end(); }
    };
    await assert.rejects(as(roleUrl(env.url, 'ccms_logs_writer'), 'DELETE FROM personal_reports'), (error) => error.code === '42501');
    assert.equal((await as(roleUrl(env.url, 'ccms_oversight_app'), 'SELECT count(*)::int AS count FROM personal_reports')).rows[0].count, 0);
  });
});

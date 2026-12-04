import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ROLES } from 'ccms-shared';
import { fetchReport, listReports } from '../src/modules/reports/reports.js';
import { withCurrentPublisherNames } from '../src/modules/reports/current-names.js';
const row = { report_id: '00000000-0000-4000-8000-000000000001', office_id: 'o', published_by: 'a', published_by_name: 'Stored mock', status: 'PUBLISHED', figures: {} };
test('report list and published/superseded detail resolve names while preserving role restrictions', async () => {
  const original = { url: process.env.IDENTITY_URL, key: process.env.SERVICE_KEY, fetch: globalThis.fetch };
  process.env.IDENTITY_URL = 'https://identity.test/api'; process.env.SERVICE_KEY = 'test-key';
  globalThis.fetch = async (url, options) => {
    assert.equal(url, 'https://identity.test/api/internal/accounts/a');
    assert.equal(options.headers['x-service-key'], 'test-key');
    return Response.json({ full_name: 'Current mock' });
  };
  const db = { query: async (sql) => {
    if (sql.includes('count(*)')) return [{ total: sql.includes('personal_reports') ? 0 : 1 }];
    if (sql.includes('combined ORDER BY')) return [{ report_id: row.report_id, source: 'office' }];
    if (sql.includes('FROM personal_reports')) return [];
    return [row];
  } };
  try {
    for (const status of ['PUBLISHED', 'SUPERSEDED']) {
      row.status = status;
      assert.equal((await fetchReport(db, { role: ROLES.SUPER_ADMIN }, row.report_id)).published_by_name, 'Current mock');
    }
    assert.equal((await listReports(db, { role: ROLES.SUPER_ADMIN }, new URLSearchParams())).items[0].published_by_name, 'Current mock');
    await assert.rejects(fetchReport(db, { role: ROLES.EXECUTIVE }, row.report_id), (error) => error.status === 404);
    row.status = 'PUBLISHED';
    const executive = await fetchReport(db, { role: ROLES.EXECUTIVE }, row.report_id);
    assert.equal(executive.published_by_name, 'Current mock');
    assert.equal(Object.hasOwn(executive, 'published_by'), false);
    const staff = await fetchReport(db, { role: ROLES.OFFICE_STAFF, officeId: 'o' }, row.report_id);
    assert.equal(Object.hasOwn(staff, 'published_by_name'), false);
    assert.equal(Object.hasOwn(staff, 'published_by'), false);
    assert.equal(row.published_by_name, 'Stored mock');
  } finally {
    globalThis.fetch = original.fetch;
    for (const [key, value] of [['IDENTITY_URL', original.url], ['SERVICE_KEY', original.key]]) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
});
test('report names fall back on missing accounts and Identity outages', async () => {
  const rows = [row, { report_id: 'restricted' }];
  const env = { IDENTITY_URL: 'https://identity.test', SERVICE_KEY: 'test-key' };
  for (const fetchImpl of [async () => { throw Error('offline'); }, async () => Response.json({})]) {
    assert.deepEqual(await withCurrentPublisherNames(rows, { env, fetchImpl }), rows);
  }
});
test('the Reports list resolves each creator from the stored creator ID, keeps the saved name as fallback, and never invents one', async () => {
  const ids = { me: '00000000-0000-4000-8000-0000000000a1', other: '00000000-0000-4000-8000-0000000000a2', gone: '00000000-0000-4000-8000-0000000000a3', staff: '00000000-0000-4000-8000-0000000000a4' };
  const office = (n, generatedBy, figures) => ({ report_id: `00000000-0000-4000-8000-00000000010${n}`, office_id: 'o', status: 'PUBLISHED', published_by: ids.other, published_by_name: 'Publisher saved', generated_by: generatedBy, figures });
  const rows = [
    office(1, ids.me, { generated_by_name: 'Me saved' }),
    office(2, ids.other, { generated_by_name: 'Other saved' }),
    office(3, ids.gone, { generated_by_name: 'Former Creator' }),
    office(4, null, {}),
  ];
  const txn = { report_id: '00000000-0000-4000-8000-000000000201', office_id: 'o', person_id: ids.staff, person_name: 'Staff saved', status: 'PUBLISHED', period_from: '2026-10-01', period_to: '2026-10-31', generated_at: null, published_at: null };
  const db = { query: async (sql, args) => {
    if (sql.includes('count(*)')) return [{ total: sql.includes('personal_reports') ? 1 : rows.length }];
    if (sql.includes('combined ORDER BY')) return [...rows.map((r) => ({ report_id: r.report_id, source: 'office' })), { report_id: txn.report_id, source: 'transaction' }];
    if (sql.includes('FROM personal_reports')) { assert.match(sql, /person_id/); return [txn]; }
    return rows.filter((r) => args[0].includes(r.report_id));
  } };
  const current = { [ids.me]: 'Me Current', [ids.other]: 'Other Current', [ids.staff]: 'Staff Current' };
  const original = { url: process.env.IDENTITY_URL, key: process.env.SERVICE_KEY, fetch: globalThis.fetch };
  process.env.IDENTITY_URL = 'https://identity.test'; process.env.SERVICE_KEY = 'test-key';
  globalThis.fetch = async (url) => {
    const id = decodeURIComponent(String(url).split('/').pop());
    return current[id] ? Response.json({ full_name: current[id] }) : new Response('{}', { status: 404 });
  };
  try {
    const { items } = await listReports(db, { id: ids.me, role: ROLES.SUPER_ADMIN }, new URLSearchParams());
    const byId = new Map(items.map((i) => [i.report_id, i]));
    assert.equal(byId.get(rows[0].report_id).generated_by_name, 'Me Current');
    assert.equal(byId.get(rows[1].report_id).generated_by_name, 'Other Current');
    assert.equal(byId.get(rows[2].report_id).generated_by_name, 'Former Creator', 'an unresolvable account keeps its saved name');
    assert.equal(byId.get(rows[3].report_id).generated_by_name, null, 'a legacy report with no creator gets no invented name');
    const t = byId.get(txn.report_id);
    assert.equal(t.kind, 'transaction');
    assert.equal(t.generated_by, ids.staff);
    assert.equal(t.generated_by_name, 'Staff Current');
    assert.equal(t.person_name, 'Staff saved');
    // creator and publisher stay separate fields
    assert.equal(byId.get(rows[1].report_id).published_by_name, 'Other Current');
  } finally {
    globalThis.fetch = original.fetch;
    for (const [key, value] of [['IDENTITY_URL', original.url], ['SERVICE_KEY', original.key]]) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
});

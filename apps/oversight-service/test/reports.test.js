// Sprint 7 CC029 / CC030 / CC031: generate, publish, correct with a new version, read and export office reports, on a real database
// as the restricted runtime role. Office and service names come from a stand-in for Core.
import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { unzipSync, strFromU8 } from 'fflate';
import { after, before, beforeEach, describe, it } from 'node:test';
import { ROLES, createDataSource, setDataSource, toManilaDate } from 'ccms-shared';
import { GET as listRoute, POST as generateRoute } from '../src/app/api/reports/route.js';
import { POST as previewExportRoute } from '../src/app/api/reports/preview-export/route.js';
import { DELETE as deleteRoute, GET as oneRoute } from '../src/app/api/reports/[id]/route.js';
import { POST as publishRoute } from '../src/app/api/reports/[id]/publish/route.js';
import { POST as versionRoute } from '../src/app/api/reports/[id]/new-version/route.js';
import { GET as csvRoute } from '../src/app/api/reports/[id]/export.csv/route.js';
import { GET as xlsxRoute } from '../src/app/api/reports/[id]/export.xlsx/route.js';
import { GET as docxRoute } from '../src/app/api/reports/[id]/export.docx/route.js';
import { entities } from '../src/lib/entities/index.js';
import { loadKpis } from '../src/modules/analytics/kpi.js';
import { BOM, cell, reportToCsv, usDate } from '../src/modules/reports/csv.js';
import { coreBaseUrl, fetchNames, setNamesProvider } from '../src/modules/reports/names.js';
import { canRead, generateReport as generateReportModel, listReports, saveReportPreview, startNewVersion } from '../src/modules/reports/reports.js';
import { fetchPersonalReport } from '../src/modules/reports/personal-reports.js';
import { OFFICE_A, OFFICE_B, USERS, call, req, roleUrl, setupTestEnv, tokens } from './helpers.js';

const SVC_1 = '11111111-1111-4111-8111-111111111111';
const SVC_2 = '22222222-2222-4222-8222-222222222222';
const OCT = { periodType: 'custom', from: '2026-10-01', to: '2026-10-31' };
const names = async ({ officeId }) => ({ officeName: officeId === OFFICE_A ? 'Office of Student Affairs' : 'Registrar', services: new Map([[SVC_1, 'Certificate of Good Moral Character'], [SVC_2, 'Número de matrícula (ñ é)']]), serviceOffices: new Map([[SVC_1, { office_id: OFFICE_A, office_name: 'Office of Student Affairs' }], [SVC_2, { office_id: OFFICE_A, office_name: 'Office of Student Affairs' }]]) });

async function exportContent(response, kind) {
  assert.equal(response.status, 200);
  if (kind === 'csv') return response.text();
  const files = unzipSync(new Uint8Array(await response.arrayBuffer()));
  return strFromU8(files[kind === 'docx' ? 'word/document.xml' : 'xl/sharedStrings.xml']);
}

describe('CSV rules', () => {
  it('formats dates as MM/DD/YYYY and neutralises formulas and quotes', () => {
    assert.equal(usDate('2026-10-05'), '10/05/2026');
    assert.equal(usDate('garbage'), '');
    assert.equal(cell('=SUM(A1)'), "'=SUM(A1)");
    assert.equal(cell('say "hi", ok'), '"say ""hi"", ok"');
    assert.equal(cell(null), '');
    assert.equal(cell(12.5), '12.5');
  });
  it('starts with a byte-order mark and ends with a total row', () => {
    const csv = reportToCsv({ office_name: 'Ñandú', period_type: 'custom', from: '2026-10-01', to: '2026-10-31', version: 2, status: 'PUBLISHED', figures: { services: [{ service_name: 'A', received: 3, results: { on_time: 1, late_total: 1, late_auto_closed: 0, on_time_rate: 50 }, pending: { count: 1 } }], total: { received: 3, results: { on_time_rate: 50 }, pending: { count: 1 } } } });
    assert.ok(csv.startsWith(BOM));
    const lines = csv.trim().split('\r\n');
    assert.equal(lines.length, 3);
    assert.match(lines[1], /^Ñandú,Custom,10\/01\/2026,10\/31\/2026,2,Published,A,3,1,1,0,50,/);
    assert.match(lines[2], /Total \(all services\)/);
  });
});

describe('names from Core', () => {
  it('accepts the base address with or without /api and fails closed', async () => {
    assert.equal(coreBaseUrl({ CORE_URL: 'http://core:3003/' }), 'http://core:3003/api');
    assert.equal(coreBaseUrl({ CORE_URL: 'http://core:3003/api' }), 'http://core:3003/api');
    assert.equal(coreBaseUrl({}), null);
    await assert.rejects(fetchNames({ officeId: OFFICE_A, authorization: 'Bearer x', env: {} }), (e) => e.status === 503 && e.code === 'CORE_UNAVAILABLE');
    await assert.rejects(fetchNames({ officeId: OFFICE_A, authorization: 'Bearer x', env: { CORE_URL: 'http://core' }, fetchImpl: async () => ({ ok: false, status: 500 }) }), (e) => e.status === 503);
  });
  it('keeps only the office’s own services and forwards the caller’s token', async () => {
    const seen = [];
    const fetchImpl = async (url, init) => {
      seen.push(init.headers.authorization);
      const body = url.endsWith('/offices') ? { items: [{ office_id: OFFICE_A, office_name: 'OSA' }] }
        : { items: [{ service_id: SVC_1, service_name: 'Mine', office_id: OFFICE_A }, { service_id: SVC_2, service_name: 'Theirs', office_id: OFFICE_B }], total: 2 };
      return { ok: true, json: async () => body };
    };
    const out = await fetchNames({ officeId: OFFICE_A, authorization: 'Bearer abc', env: { CORE_URL: 'http://core' }, fetchImpl });
    assert.equal(out.officeName, 'OSA');
    assert.deepEqual([...out.services], [[SVC_1, 'Mine']]);
    assert.ok(seen.every((a) => a === 'Bearer abc'));
  });
});

describe('Reports through the routes (real database, runtime role)', () => {
  let env;
  let writer;
  before(async () => {
    env = await setupTestEnv();
    writer = createDataSource({ url: roleUrl(env.url, 'ccms_logs_writer'), entities, synchronize: false });
    await writer.initialize();
    setNamesProvider(names);
  });
  after(async () => {
    setNamesProvider(null);
    await writer?.destroy();
    await env?.teardown();
  });
  beforeEach(async () => {
    await env.ds.query('DELETE FROM reports');
    await env.ds.query('DELETE FROM analytics_transactions');
    await env.ds.query(`DELETE FROM audit_log WHERE action = 'REPORT_PUBLISHED'`);
    setDataSource(writer);
  });

  async function tx(over = {}) {
    const r = { office_id: OFFICE_A, service_id: SVC_1, started_at: '2026-10-05T01:00:00Z', ended_at: '2026-10-05T02:00:00Z', status: 'COMPLETED', elapsed: 30, variance: -10, compliant: true, ...over };
    await env.ds.query(
      `INSERT INTO analytics_transactions (transaction_id, tracking_no, office_id, service_id, service_code, classification, client_type, standard_days, standard_hours, standard_minutes,
         started_at, ended_at, status, elapsed_working_minutes, is_compliant, variance_minutes, held_minutes, is_backdated, started_outside_hours, registry_status, started_by_user_id, event_version, is_seeded)
       VALUES ($1,$2,$3,$4,'X','SIMPLE','STUDENT',0,1,0,$5,$6,$7,$8,$9,$10,0,false,false,'NONE',$11,1,false)`,
      [randomUUID(), `T-${randomUUID().slice(0, 8)}`, r.office_id, r.service_id, r.started_at, r.ended_at, r.status, r.elapsed, r.compliant, r.variance, USERS.staffA],
    );
  }
  const seed = async () => {
    await tx(); // on time
    await tx({ service_id: SVC_2, elapsed: 90, variance: 30, compliant: false }); // late
    await tx({ status: 'CANCELLED', ended_at: null, elapsed: null, variance: null, compliant: null });
    await tx({ status: 'AUTO_CLOSED', ended_at: null, elapsed: null, variance: null, compliant: null });
    await tx({ status: 'IN_PROGRESS', ended_at: null, elapsed: null, variance: null, compliant: null });
    await tx({ office_id: OFFICE_B }); // another office, never in office A's report
  };
  const generate = (token, body = { officeId: OFFICE_A, ...OCT }) => call(generateRoute, req('POST', '/reports', { token, body }));
  const list = (token, query = '') => call(listRoute, req('GET', `/reports${query}`, { token }));
  const one = (token, id) => call(oneRoute, req('GET', `/reports/${id}`, { token }), { params: { id } });
  const remove = (token, id) => call(deleteRoute, req('DELETE', `/reports/${id}`, { token }), { params: { id } });
  const publish = (token, id, body = { confirm: true }) => call(publishRoute, req('POST', `/reports/${id}/publish`, { token, body }), { params: { id } });
  const newVersion = (token, id, body) => call(versionRoute, req('POST', `/reports/${id}/new-version`, { token, body }), { params: { id } });

  it('previews all office formats with the existing scope, only while enabled', async (t) => {
    const previous = process.env.REPORT_FORMAT_PREVIEWS;
    t.after(() => { if (previous === undefined) delete process.env.REPORT_FORMAT_PREVIEWS; else process.env.REPORT_FORMAT_PREVIEWS = previous; });
    delete process.env.REPORT_FORMAT_PREVIEWS;
    await seed();
    const base = { officeId: OFFICE_A, ...OCT, preview: true };
    assert.equal((await list(tokens.officeHeadA)).body.format_previews, false);
    assert.equal((await generate(tokens.officeHeadA, { ...base, reportFormat: 'detailed' })).status, 400);
    const summary = (await generate(tokens.officeHeadA, base)).body;
    assert.ok(summary.preview_token);
    process.env.REPORT_FORMAT_PREVIEWS = 'true';
    assert.equal((await list(tokens.officeHeadA)).body.format_previews, true);
    assert.equal((await list(tokens.executive)).body.format_previews, false);
    for (const format of ['detailed', 'combined']) {
      for (const token of [tokens.officeHeadA, tokens.superAdmin]) {
        const { status, body } = await generate(token, { ...base, reportFormat: format });
        assert.equal(status, 200);
        assert.equal(body.figures.report_format, format);
        for (const key of ['received', 'results', 'finished_early', 'outcomes']) {
          assert.deepEqual(body.figures.total[key], summary.figures.total[key]);
        }
        assert.ok(body.figures.detail_records.length > 0);
        assert.ok(body.figures.detail_records.every((r) => r.office_id === OFFICE_A));
        assert.equal(body.figures.detail_records.filter((r) => r.counts.received).length, summary.figures.total.received);
        assert.match(body.preview_token, /^[A-Za-z0-9_-]{43}$/);
        for (const kind of ['csv', 'xlsx', 'docx']) {
          const contents = await exportContent(await previewExportRoute(req('POST', '/reports/preview-export', { token, body: { previewToken: body.preview_token, format: kind } })), kind);
          assert.equal(contents.includes('Service Performance Summary'), format === 'combined');
          assert.ok(contents.includes('Detailed Transaction Records') && contents.includes('Performance summary'));
          for (const record of body.figures.detail_records) assert.ok(contents.includes(record.tracking_no));
        }
      }
    }
    const campus = await generate(tokens.superAdmin, { wholeOffice: true, ...OCT, reportFormat: 'combined', preview: true });
    assert.equal(campus.status, 200);
    assert.equal(new Set(campus.body.figures.detail_records.map((r) => r.office_id)).size, 2);
    assert.equal((await generate(tokens.officeHeadA, { ...base, officeId: OFFICE_B, reportFormat: 'combined' })).status, 403);
    assert.equal((await generate(tokens.officeStaffA, { ...base, reportFormat: 'detailed' })).status, 403);
    assert.equal((await generate(tokens.superAdmin, { ...base, preview: false, reportFormat: 'detailed' })).status, 400);
    assert.equal((await env.ds.query('SELECT count(*)::int AS n FROM reports'))[0].n, 0);
  });

  it('publishes a preview atomically for Executive access and refuses duplicate and draft downloads', async () => {
    await seed();
    const preview = await generate(tokens.officeHeadA, { officeId: OFFICE_A, serviceId: SVC_1, ...OCT, preview: true });
    assert.equal(preview.status, 200);
    const draft = await generate(tokens.officeHeadA, { officeId: OFFICE_A, serviceId: SVC_1, ...OCT });
    assert.equal((await one(tokens.executive, draft.body.report_id)).status, 404);
    for (const route of [csvRoute, xlsxRoute, docxRoute]) {
      assert.equal((await route(req('GET', '/reports/export', { token: tokens.executive }), { params: Promise.resolve({ id: draft.body.report_id }) })).status, 404);
    }
    assert.equal((await generate(tokens.superAdmin, { publishPreviewToken: preview.body.preview_token })).status, 403);
    const published = await generate(tokens.officeHeadA, { publishPreviewToken: preview.body.preview_token });
    assert.equal(published.status, 200);
    assert.equal(published.body.report_id, draft.body.report_id);
    assert.equal(published.body.status, 'PUBLISHED');
    assert.equal(published.body.service_id, SVC_1);
    assert.deepEqual(published.body.figures.total, preview.body.figures.total);
    assert.ok(published.body.published_at && published.body.published_by);
    assert.equal((await generate(tokens.officeHeadA, { publishPreviewToken: preview.body.preview_token })).status, 409);
    assert.equal((await env.ds.query('SELECT count(*)::int AS n FROM reports'))[0].n, 1);
    const execList = await list(tokens.executive);
    assert.ok(execList.body.items.some((r) => r.report_id === draft.body.report_id));
    const executive = await one(tokens.executive, draft.body.report_id);
    assert.equal(executive.status, 200);
    assert.equal(executive.body.status, 'PUBLISHED');
    assert.equal(executive.body.published_by_name, 'Alex Head');
    assert.equal(executive.body.published_at, published.body.published_at);
    assert.deepEqual(executive.body.figures.total, preview.body.figures.total);
    for (const [route, format] of [[csvRoute, 'csv'], [xlsxRoute, 'xlsx'], [docxRoute, 'docx']]) {
      const response = await route(req('GET', '/reports/export', { token: tokens.executive }), { params: Promise.resolve({ id: draft.body.report_id }) });
      assert.equal(response.status, 200);
      const bytes = new Uint8Array(await response.arrayBuffer());
      const xml = format === 'csv' ? new TextDecoder().decode(bytes) : strFromU8(unzipSync(bytes)[format === 'xlsx' ? 'xl/sharedStrings.xml' : 'word/document.xml']);
      for (const value of ['Office of Student Affairs', 'Certificate of Good Moral Character', 'Total (all services)', 'Alex Head']) assert.ok(xml.includes(value), format + ': ' + value);
    }
    assert.equal((await one(tokens.officeHeadB, draft.body.report_id)).status, 404);
    assert.equal((await publish(tokens.officeHeadB, draft.body.report_id)).status, 403);
  });

  it('AC1/AC2: the draft equals the KPI module, per service and in total, with cancelled/auto-closed/pending as their own lines', async () => {
    await seed();
    const made = await generate(tokens.officeHeadA);
    assert.equal(made.status, 200);
    assert.equal(made.body.status, 'DRAFT');
    assert.equal(made.body.version, 1);
    assert.equal(made.body.office_name, 'Office of Student Affairs');
    const period = { from: '2026-10-01', to: '2026-10-31' };
    const total = await loadKpis(env.ds, { officeId: OFFICE_A, groupBy: 'total', period, now: new Date(made.body.generated_at) });
    assert.deepEqual(made.body.figures.total, total.totals);
    const t = made.body.figures.total;
    assert.equal(t.cancelled, 1);
    assert.equal(t.auto_closed, 1);
    assert.equal(t.pending.count, 1);
    assert.equal(t.results.on_time, 1);
    assert.equal(t.results.late_total, 2); // one late and one auto-closed (K27)
    assert.equal(t.results.on_time_rate, 33.3);
    const services = made.body.figures.services;
    assert.deepEqual(services.map((s) => s.service_name).sort(), ['Certificate of Good Moral Character', 'Número de matrícula (ñ é)'].sort());
    assert.equal(services.reduce((n, s) => n + s.received, 0), t.received);
  });

  it('AC3: every period type works and half-year is the default', async () => {
    for (const periodType of ['weekly', 'monthly', 'annual']) {
      const r = await generate(tokens.officeHeadA, { officeId: OFFICE_A, periodType, date: '2026-10-15' });
      assert.equal(r.status, 200, periodType);
      assert.equal(r.body.period_type, periodType);
    }
    const def = await generate(tokens.officeHeadA, { officeId: OFFICE_A, date: '2026-10-15' });
    assert.equal(def.body.period_type, 'half_year');
    assert.equal(def.body.from, '2026-07-01');
    assert.equal(def.body.to, toManilaDate(new Date()) < '2026-12-31' ? toManilaDate(new Date()) : '2026-12-31');
    assert.equal((await generate(tokens.officeHeadA, { officeId: OFFICE_A, periodType: 'custom', from: '2026-10-09', to: '2026-10-01' })).status, 400);
    assert.equal((await generate(tokens.officeHeadA, { officeId: OFFICE_A, periodType: 'daily' })).status, 400);
    assert.equal((await generate(tokens.officeHeadA, { officeId: 'nope' })).status, 400);
  });

  it('uses the capped Manila week for report figures and retains it in the saved snapshot', async () => {
    await tx({ started_at: '2026-12-04T15:59:00Z', ended_at: '2026-12-04T15:59:30Z' });
    await tx({ started_at: '2026-12-04T16:00:00Z', ended_at: '2026-12-04T16:01:00Z' });
    const actor = { id: USERS.headA, role: ROLES.OFFICE_HEAD, officeId: OFFICE_A, fullName: 'Head' };
    const preview = await generateReportModel(writer, actor, { officeId: OFFICE_A, periodType: 'weekly', date: '2026-12-04' }, { authorization: 'Bearer test', now: new Date('2026-12-04T12:00:00Z'), preview: true });
    assert.equal(preview.from, '2026-11-30');
    assert.equal(preview.to, '2026-12-04');
    assert.equal(preview.figures.total.received, 1);
    assert.equal(preview.figures.total.outcomes.completed, 1);
    const saved = await saveReportPreview(writer, actor, preview.preview_token);
    assert.equal(saved.to, '2026-12-04');
    assert.equal((await one(tokens.officeHeadA, saved.report_id)).body.to, '2026-12-04');
  });

  it('freezes a reconciled detailed snapshot when explicitly enabled internally', async () => {
    await tx({ started_at: '2026-10-05T01:00:00Z', ended_at: '2026-10-05T02:00:00Z' });
    const actor = { id: USERS.headA, role: ROLES.OFFICE_HEAD, officeId: OFFICE_A };
    const preview = await generateReportModel(writer, actor, { officeId: OFFICE_A, ...OCT, reportFormat: 'combined' }, { authorization: 'Bearer test', preview: true, enableDetailed: true });
    assert.equal(preview.figures.report_format, 'combined');
    assert.equal(preview.figures.detail_records.filter((row) => row.counts.received).length, preview.figures.total.received);
    assert.equal(preview.figures.detail_records.filter((row) => row.counts.on_time).length, preview.figures.total.results.on_time);
    await tx({ started_at: '2026-10-06T01:00:00Z', ended_at: '2026-10-06T02:00:00Z' });
    const saved = await saveReportPreview(writer, actor, preview.preview_token);
    assert.deepEqual(saved.figures.detail_records, preview.figures.detail_records);
    assert.equal(saved.figures.report_format, 'combined');
    const reopened = await one(tokens.officeHeadA, saved.report_id);
    assert.deepEqual(reopened.body.figures.detail_records, preview.figures.detail_records);
    assert.equal((await publish(tokens.officeHeadA, saved.report_id)).status, 200);
    // The HTTP correction route remains disabled; the legacy version builder still preserves the format if used.
    const corrected = await startNewVersion(writer, actor, saved.report_id, { reason: 'Updated records' }, { authorization: 'Bearer test' });
    assert.equal(corrected.figures.report_format, 'combined');
    assert.equal(corrected.figures.total.received, 2);
    assert.equal((await one(tokens.officeHeadA, saved.report_id)).body.figures.total.received, 1);
  });

  it('reopens the exact saved format and figures across concurrent saves, publication and historical versions', async (t) => {
    const previous = process.env.REPORT_FORMAT_PREVIEWS;
    t.after(() => { if (previous === undefined) delete process.env.REPORT_FORMAT_PREVIEWS; else process.env.REPORT_FORMAT_PREVIEWS = previous; });
    process.env.REPORT_FORMAT_PREVIEWS = 'true';
    await seed();
    for (const reportFormat of ['summary', 'detailed', 'combined']) {
      const body = { officeId: OFFICE_A, ...OCT, preview: true, reportFormat };
      const preview = (await generate(tokens.superAdmin, body)).body;
      await tx();
      const copies = await Promise.all(Array.from({ length: 2 }, () => generate(tokens.superAdmin, { previewToken: preview.preview_token })));
      assert.ok(copies.every((copy) => copy.status === 200));
      assert.equal(copies[0].body.report_id, copies[1].body.report_id);
      const copy = (await one(tokens.superAdmin, copies[0].body.report_id)).body;
      assert.equal(copy.figures.report_format, reportFormat);
      assert.deepEqual(copy.figures.total, preview.figures.total);
      assert.deepEqual(copy.figures.detail_records, preview.figures.detail_records);
      assert.equal((await one(tokens.officeHeadA, copy.report_id)).status, 404);
    }
    const head = { id: USERS.headA, officeId: OFFICE_A, role: ROLES.OFFICE_HEAD };
    let stars = 4;
    const preview = await generateReportModel(writer, head, { ...OCT, officeId: OFFICE_A, serviceId: SVC_1, reportFormat: 'combined' }, {
      preview: true, enableDetailed: true, authorization: 'Bearer test',
      env: { OPERATIONS_SERVICE_URL: 'http://operations' }, fetchImpl: async () => ({ ok: true, json: async () => ({
        items: [{ service_id: SVC_1, service_name: 'Clearance', count: 2, average: stars }, { service_id: SVC_2, count: 20, average: 1 }], total_count: 22, average: 1.27,
      }) }),
    });
    assert.equal(preview.figures.ratings.items.length, 1);
    assert.equal(preview.figures.ratings.average, 4);
    stars = 2;
    const published = await generate(tokens.officeHeadA, { publishPreviewToken: preview.preview_token });
    assert.equal(published.status, 200);
    const original = published.body;
    await tx();
    const next = await startNewVersion(writer, head, original.report_id, { reason: 'Historical version fixture' });
    assert.equal((await publish(tokens.officeHeadA, next.report_id, { confirm: true, expectedSnapshotId: original.figures.snapshot_id })).status, 409);
    assert.equal((await publish(tokens.officeHeadA, next.report_id, { confirm: true, expectedSnapshotId: next.figures.snapshot_id })).status, 200);
    const old = (await one(tokens.officeHeadA, original.report_id)).body;
    const current = (await one(tokens.officeHeadA, next.report_id)).body;
    assert.deepEqual(old.figures, original.figures);
    assert.equal(old.figures.ratings.average, 4);
    assert.equal(old.status, 'SUPERSEDED');
    assert.equal(old.replaced_by_report_id, current.report_id);
    assert.equal(current.supersedes_report_id, old.report_id);
    assert.equal(current.figures.report_format, 'combined');
    assert.equal(current.figures.total.received, old.figures.total.received + 1);
    assert.equal((await one(tokens.executive, current.report_id)).body.figures.detail_records, undefined);
    const extra = current.figures.detail_records.find((r) => !old.figures.detail_records.some((prior) => prior.tracking_no === r.tracking_no));
    assert.ok(extra);
    for (const [kind, route] of [['csv', csvRoute], ['xlsx', xlsxRoute], ['docx', docxRoute]]) {
      const download = (id, token) => route(req('GET', '/reports/' + id + '/export.' + kind, { token }), { params: { id } });
      const originalFile = await exportContent(await download(old.report_id, tokens.officeHeadA), kind);
      const newFile = await exportContent(await download(current.report_id, tokens.officeHeadA), kind);
      assert.ok(!originalFile.includes(extra.tracking_no) && newFile.includes(extra.tracking_no));
      assert.ok(originalFile.includes('Service ratings') && newFile.includes('Service Performance Summary'));
      const aggregate = await exportContent(await download(current.report_id, tokens.executive), kind);
      assert.ok(aggregate.includes('Total (all services)') && !aggregate.includes('Transaction reference'));
      for (const row of current.figures.detail_records) assert.ok(!aggregate.includes(row.tracking_no));
      assert.equal((await download(old.report_id, tokens.officeHeadB)).status, 404);
    }
    await env.ds.query("UPDATE reports SET figures = figures - 'report_format' - 'detail_records' - 'ratings' WHERE owner_id IS NOT NULL");
    assert.equal((await list(tokens.superAdmin)).body.items.find((r) => r.private_copy).report_format, 'summary');
  });

  it('enforces office and role scope for internally enabled detailed snapshots', async () => {
    await tx();
    const options = { authorization: 'Bearer test', preview: true, enableDetailed: true };
    const request = { officeId: OFFICE_A, ...OCT, reportFormat: 'detailed' };
    const ownHead = { id: USERS.headA, role: ROLES.OFFICE_HEAD, officeId: OFFICE_A };
    const admin = { id: USERS.adminId, role: ROLES.SUPER_ADMIN };
    assert.equal((await generateReportModel(writer, ownHead, request, options)).figures.report_format, 'detailed');
    assert.equal((await generateReportModel(writer, admin, { wholeOffice: true, ...OCT, reportFormat: 'detailed' }, options)).figures.report_format, 'detailed');
    await assert.rejects(() => generateReportModel(writer, { ...ownHead, officeId: OFFICE_B }, request, options));
    await assert.rejects(() => generateReportModel(writer, { id: USERS.staffA, role: ROLES.OFFICE_STAFF, officeId: OFFICE_A }, request, options));
    await assert.rejects(() => generateReportModel(writer, { id: USERS.execId, role: ROLES.EXECUTIVE }, request, options));
  });

  it('generating again refreshes the same draft (any number of times)', async () => {
    const first = await generate(tokens.officeHeadA);
    await seed();
    const second = await generate(tokens.officeHeadA);
    assert.equal(second.body.report_id, first.body.report_id);
    assert.equal(second.body.figures.total.received, 5);
    assert.equal((await env.ds.query(`SELECT count(*)::int AS n FROM reports`))[0].n, 1);
  });

  for (const [role, tokenName, scope] of [['Super Admin', 'superAdmin', { wholeOffice: true }], ['Office Head', 'officeHeadA', { officeId: OFFICE_A }]]) {
    it(`${role} previews without saving, then saves the same snapshot once and filters it as Saved`, async () => {
      await tx();
      const preview = await generate(tokens[tokenName], { ...scope, ...OCT, preview: true });
      assert.equal(preview.status, 200);
      assert.equal(preview.body.status, 'PREVIEW');
      assert.equal((await env.ds.query('SELECT count(*)::int AS n FROM reports'))[0].n, 0);
      assert.equal((await list(tokens[tokenName], '?status=SAVED')).body.total, 0);
      for (const format of ['csv', 'xlsx', 'docx']) {
        const response = await previewExportRoute(req('POST', '/reports/preview-export', { token: tokens[tokenName], body: { previewToken: preview.body.preview_token, format } }));
        assert.equal(response.status, 200);
        assert.match(response.headers.get('content-disposition'), new RegExp(`\\.${format}"`));
        assert.ok((await response.arrayBuffer()).byteLength > 20);
      }
      const wrongActor = await generate(tokens[tokenName === 'superAdmin' ? 'officeHeadA' : 'superAdmin'], { previewToken: preview.body.preview_token });
      assert.equal(wrongActor.status, 400);
      const saved = await generate(tokens[tokenName], { previewToken: preview.body.preview_token });
      assert.equal(saved.status, 200);
      assert.equal(saved.body.status, 'SAVED');
      assert.equal(saved.body.figures.total.received, preview.body.figures.total.received);
      assert.equal(saved.body.published_at, null);
      assert.ok(saved.body.generated_by);
      const again = await generate(tokens[tokenName], { previewToken: preview.body.preview_token });
      assert.equal(again.body.report_id, saved.body.report_id);
      const resaved = await generate(tokens[tokenName], { saveReportId: saved.body.report_id });
      assert.equal(resaved.body.report_id, saved.body.report_id);
      assert.equal(resaved.body.status, 'SAVED');
      assert.equal((await list(tokens[tokenName], '?status=SAVED')).body.total, 1);
      assert.equal((await one(tokens[tokenName], saved.body.report_id)).body.status, 'SAVED');
      await tx();
      const changedPreview = await generate(tokens[tokenName], { ...scope, ...OCT, preview: true });
      assert.equal(changedPreview.body.figures.total.received, 2);
      assert.equal((await one(tokens[tokenName], saved.body.report_id)).body.figures.total.received, 1, 'discarding a later preview leaves the saved report unchanged');
      assert.equal((await list(tokens[tokenName], '?status=SAVED')).body.total, 1);
      const updated = await generate(tokens[tokenName], { previewToken: changedPreview.body.preview_token });
      assert.equal(updated.body.report_id, saved.body.report_id);
      assert.equal(updated.body.figures.total.received, 2);
      if (tokenName === 'officeHeadA') {
        // An Office Head's unpublished report stays with the office until it is published.
        assert.equal((await list(tokens.superAdmin, '?status=SAVED')).body.total, 0);
        assert.equal((await one(tokens.superAdmin, saved.body.report_id)).status, 404);
      } else {
        // A Super Admin's save is their own private copy.
        assert.equal(saved.body.private_copy, true);
        assert.equal((await one(tokens.officeHeadA, saved.body.report_id)).status, 404);
        assert.equal((await one(tokens.executive, saved.body.report_id)).status, 404);
      }
      assert.equal((await generate(tokens[tokenName], { previewToken: `${preview.body.preview_token}x` })).status, 400);
    });
  }

  it('lists drafts and published reports by saved generation time, even when the newest report covers an older period', async () => {
    await seed();
    const earlier = (await generate(tokens.officeHeadA, { officeId: OFFICE_A, periodType: 'monthly', date: '2026-10-15' })).body;
    const published = await publish(tokens.officeHeadA, earlier.report_id);
    assert.equal(published.body.generated_at, earlier.generated_at, 'publishing changes the status, not the original generation timestamp');
    await env.ds.query(`UPDATE reports SET generated_at = '2099-01-01T00:00:00.000Z' WHERE report_id = $1`, [earlier.report_id]);

    // This September report is for an older reporting period, but it was generated later and must lead the list.
    const later = (await generate(tokens.officeHeadA, { officeId: OFFICE_A, periodType: 'monthly', date: '2026-09-15' })).body;
    await env.ds.query(`UPDATE reports SET generated_at = '2099-01-02T00:00:00.000Z' WHERE report_id = $1`, [later.report_id]);

    const items = (await list(tokens.officeHeadA)).body.items;
    assert.deepEqual(items.slice(0, 2).map((row) => row.report_id), [later.report_id, earlier.report_id]);
    assert.deepEqual(items.slice(0, 2).map((row) => row.status), ['DRAFT', 'PUBLISHED']);
    assert.equal(items[0].generated_at, '2099-01-02T00:00:00.000Z');
  });

  it('allows a visible draft to be discarded, but never deletes a published report', async () => {
    const draft = (await generate(tokens.officeHeadA)).body;
    assert.equal((await remove(tokens.officeHeadB, draft.report_id)).status, 404, 'another office cannot discover or remove it');
    assert.equal((await remove(tokens.officeStaffA, draft.report_id)).status, 403, 'staff cannot remove an office report');
    const deleted = await remove(tokens.officeHeadA, draft.report_id);
    assert.equal(deleted.status, 200);
    assert.deepEqual(deleted.body, { report_id: draft.report_id, deleted: true });
    assert.equal((await one(tokens.officeHeadA, draft.report_id)).status, 404);
    assert.equal((await env.ds.query('SELECT count(*)::int AS n FROM reports WHERE report_id = $1', [draft.report_id]))[0].n, 0);
    const audit = await env.ds.query("SELECT before_value, after_value FROM audit_log WHERE action = 'REPORT_DRAFT_DELETED' AND entity_id = $1", [draft.report_id]);
    assert.deepEqual(audit[0].before_value.status, 'DRAFT');
    assert.equal(audit[0].after_value.deleted, true);

    const published = (await generate(tokens.officeHeadA)).body;
    await publish(tokens.officeHeadA, published.report_id);
    const refused = await remove(tokens.officeHeadA, published.report_id);
    assert.equal(refused.status, 409);
    assert.equal(refused.body.error.code, 'REPORT_NOT_A_DRAFT');
    assert.equal((await one(tokens.officeHeadA, published.report_id)).body.status, 'PUBLISHED');
  });

  it('AC6: roles and offices', async () => {
    assert.equal((await generate(tokens.officeHeadB, { officeId: OFFICE_A, ...OCT })).status, 403);
    assert.equal((await generate(tokens.officeStaffA)).status, 403);
    assert.equal((await generate(tokens.executive)).status, 403);
    assert.equal((await generate(tokens.superAdmin, { officeId: OFFICE_B, ...OCT })).status, 200, 'the Super Admin may generate a named-office report (but not publish it - see CC030 below)');
    assert.equal((await generate(tokens.officeHeadB, { officeId: OFFICE_B, ...OCT })).status, 200);
    assert.equal((await generate(null)).status, 401);
  });

  it('scopes Super Admin Whole Office/named-office reports and Office Head Whole Service/named-service reports on the server', async () => {
    await seed();
    const wholeOffice = await generate(tokens.superAdmin, { wholeOffice: true, ...OCT });
    assert.equal(wholeOffice.status, 200);
    assert.equal(wholeOffice.body.office_id, null);
    assert.equal(wholeOffice.body.service_id, null);
    assert.equal(wholeOffice.body.figures.total.received, 6, 'Whole Office includes every office');

    const namedOffice = await generate(tokens.superAdmin, { officeId: OFFICE_B, periodType: 'monthly', date: '2026-10-15' });
    assert.equal(namedOffice.status, 200);
    assert.equal(namedOffice.body.office_id, OFFICE_B);
    assert.equal(namedOffice.body.service_id, null);
    assert.equal(namedOffice.body.figures.total.received, 1, 'a named office excludes the others');

    const wholeService = await generate(tokens.officeHeadA, { officeId: OFFICE_A, ...OCT });
    const namedService = await generate(tokens.officeHeadA, { officeId: OFFICE_A, serviceId: SVC_1, ...OCT });
    assert.equal(wholeService.status, 200);
    assert.equal(wholeService.body.service_id, null);
    assert.equal(namedService.status, 200);
    assert.equal(namedService.body.service_id, SVC_1);
    assert.ok(namedService.body.figures.services.every((row) => row.service_id === SVC_1), 'a named service excludes the others');

    assert.equal((await generate(tokens.superAdmin, { officeId: OFFICE_A, wholeOffice: true, ...OCT })).status, 400, 'Whole Office and a named office are mutually exclusive');
    assert.equal((await generate(tokens.superAdmin, { serviceId: SVC_1, officeId: OFFICE_A, ...OCT })).status, 400, 'Super Admin cannot narrow by service');
    assert.equal((await generate(tokens.officeHeadB, { officeId: OFFICE_A, ...OCT })).status, 403, 'an Office Head cannot leave their office');
  });

  it('keeps Whole Office scope when an academic term is resolved to its saved dates', async () => {
    await tx();
    const actor = { id: USERS.adminId, role: ROLES.SUPER_ADMIN, fullName: 'Sam Admin' };
    const response = await generateReportModel(writer, actor, { wholeOffice: true, term: '2026-1S' }, {
      authorization: 'Bearer test',
      env: { CORE_URL: 'http://core.example' },
      fetchImpl: async (url) => ({
        ok: true,
        json: async () => (url.endsWith('/terms/sms')
          ? { enabled: false }
          : { items: [{ term_code: '2026-1S', term_name: 'First Semester', academic_year: '2026-2027', start_date: '2026-08-17', end_date: '2026-12-02' }] }),
      }),
    });
    assert.equal(response.office_id, null);
    assert.equal(response.service_id, null);
    // A directly generated (non-preview) report also keeps its creator's name with the creator ID.
    assert.equal(response.generated_by, USERS.adminId);
    assert.equal(response.generated_by_name, 'Sam Admin');
    assert.equal(response.from, '2026-08-17');
    assert.equal(response.to, '2026-12-02');
    assert.equal(response.period_type, 'custom');
    assert.match(response.figures.period_label, /First Semester/);
  });

  it('generates Whole Office with one populated and one empty office, and distinguishes an empty period from Core failure', async () => {
    await tx();
    let calls = 0;
    setNamesProvider((args) => fetchNames({ ...args, env: { CORE_URL: 'http://core' }, fetchImpl: async (url, init) => {
      calls += 1;
      assert.ok(init.headers.authorization.startsWith('Bearer '));
      assert.match(url, /status=all/);
      assert.doesNotMatch(url, /office_id=/);
      return { ok: true, json: async () => ({ total: 2, items: [
        { office_id: OFFICE_A, office_name: 'Office A', service_id: SVC_1, service_name: 'Certificate' },
        { office_id: OFFICE_B, office_name: 'Office B', service_id: SVC_2, service_name: 'Other service' },
      ] }) };
    } }));
    try {
      const made = await generate(tokens.superAdmin, { wholeOffice: true, ...OCT });
      assert.equal(made.status, 200);
      assert.equal(made.body.figures.total.received, 1);
      assert.equal(made.body.figures.total.outcomes.completed, 1);
      assert.equal(made.body.figures.services[0].service_name, 'Certificate');
      assert.equal(made.body.figures.services[0].office_name, 'Office A');
      assert.equal(made.body.figures.services.length, 1, 'the empty office adds no service rows');
      assert.equal(made.body.figures.services.reduce((n, item) => n + item.received, 0), 1);
      assert.equal(calls, 1);
      const empty = await generate(tokens.superAdmin, { wholeOffice: true, periodType: 'custom', from: '2026-08-01', to: '2026-08-31' });
      assert.equal(empty.status, 400);
      assert.equal(empty.body.error.code, 'NO_TRANSACTIONS');
      assert.equal(empty.body.error.message, 'No transactions found for the selected period.');
      assert.equal(calls, 1, 'an empty period does not depend on Core');
      setNamesProvider((args) => fetchNames({ ...args, env: { CORE_URL: 'http://core' }, fetchImpl: async () => ({ ok: false, status: 503 }) }));
      const failed = await generate(tokens.superAdmin, { wholeOffice: true, ...OCT });
      assert.equal(failed.status, 503);
      assert.equal(failed.body.error.code, 'CORE_UNAVAILABLE');
      assert.equal((await env.ds.query('SELECT count(*)::int AS n FROM reports'))[0].n, 1, 'a failure does not overwrite or create a draft');
    } finally { setNamesProvider(names); }
  });

  it('qualifies starts and completions using Manila dates, not unrelated open requests', async () => {
    await tx({ started_at: '2026-09-30T15:59:00Z', ended_at: '2026-09-30T16:00:00Z' }); // completed Oct 1 in Manila
    await tx({ started_at: '2026-09-01T00:00:00Z', ended_at: null, status: 'IN_PROGRESS', elapsed: null, variance: null, compliant: null });
    const made = await generate(tokens.superAdmin, { wholeOffice: true, periodType: 'custom', from: '2026-10-01', to: '2026-10-01' });
    assert.equal(made.status, 200);
    assert.equal(made.body.figures.total.received, 0);
    assert.equal(made.body.figures.total.outcomes.completed, 1);
    assert.equal(made.body.figures.total.pending.count, 1);
    const empty = await generate(tokens.superAdmin, { wholeOffice: true, periodType: 'custom', from: '2026-08-01', to: '2026-08-31' });
    assert.equal(empty.body.error.code, 'NO_TRANSACTIONS');
  });

  it('resolves missing services from scoped Operations snapshots, retains unknown IDs and fails on Operations outage', async () => {
    await tx();
    await tx({ office_id: OFFICE_B, service_id: SVC_2 });
    setNamesProvider(async () => ({ officeName: null, services: new Map(), serviceOffices: new Map() }));
    const actor = { id: USERS.adminId, role: ROLES.SUPER_ADMIN };
    const options = { authorization: 'Bearer test', env: { OPERATIONS_SERVICE_URL: 'http://ops', SERVICE_KEY: 'test-key' }, fetchImpl: async (url, init) => {
      assert.match(url, /internal\/report-names$/);
      assert.equal(init.headers['x-service-key'], 'test-key');
      const pairs = JSON.parse(init.body).pairs;
      assert.deepEqual(new Set(pairs.map((p) => p.office_id)), new Set([OFFICE_A, OFFICE_B]));
      return { ok: true, json: async () => ({ items: [{ office_id: OFFICE_A, service_id: SVC_1, office_name: 'Old office', service_name: 'Old service' }] }) };
    } };
    try {
      const report = await generateReportModel(writer, actor, { wholeOffice: true, ...OCT }, options);
      assert.equal(report.figures.total.received, 2);
      assert.equal(report.figures.services.find((s) => s.service_id === SVC_1).service_name, 'Old service');
      assert.equal(report.figures.services.find((s) => s.service_id === SVC_2).service_name, `Unknown service (${SVC_2})`);
      assert.equal(report.figures.services.find((s) => s.service_id === SVC_2).office_name, `Unknown office (${OFFICE_B})`);
      await assert.rejects(generateReportModel(writer, actor, { wholeOffice: true, ...OCT }, { ...options, fetchImpl: async () => { throw new Error('offline'); } }), (err) => err.code === 'CORE_UNAVAILABLE');
    } finally { setNamesProvider(names); }
  });

  it('CC030: publish needs the confirmation, freezes the figures, is audited, and a second publish is refused', async () => {
    await seed();
    const draft = (await generate(tokens.officeHeadA)).body;
    assert.equal((await publish(tokens.officeHeadA, draft.report_id, {})).status, 400);
    assert.equal((await publish(tokens.officeHeadB, draft.report_id)).status, 403);
    const done = await publish(tokens.officeHeadA, draft.report_id);
    assert.equal(done.status, 200);
    assert.equal(done.body.status, 'PUBLISHED');
    assert.equal(done.body.published_by, USERS.headA);
    assert.ok(done.body.published_at);
    assert.deepEqual(done.body.figures, draft.figures);
    // Later transactions and a repeated publish change nothing.
    await tx({ started_at: '2026-10-20T01:00:00Z', ended_at: '2026-10-20T02:00:00Z' });
    await tx({ status: 'CANCELLED', ended_at: null, elapsed: null, variance: null, compliant: null });
    assert.deepEqual((await one(tokens.officeHeadA, draft.report_id)).body.figures, draft.figures);
    const again = await publish(tokens.officeHeadA, draft.report_id);
    assert.equal(again.status, 409);
    assert.equal(again.body.error.code, 'REPORT_NOT_A_DRAFT');
    const regen = await generate(tokens.officeHeadA);
    assert.equal(regen.status, 409);
    assert.equal(regen.body.error.code, 'REPORT_ALREADY_PUBLISHED');
    const audit = await env.ds.query(`SELECT actor_user_id, actor_role, entity_type, entity_id, office_id, after_value FROM audit_log WHERE action = 'REPORT_PUBLISHED'`);
    assert.equal(audit.length, 1);
    assert.equal(audit[0].actor_user_id, USERS.headA);
    assert.equal(audit[0].entity_id, draft.report_id);
    assert.equal(audit[0].after_value.version, 1);
  });

  it('CC030: the Super Admin cannot publish; only the Office Head of the office does', async () => {
    const draft = (await generate(tokens.officeHeadB, { officeId: OFFICE_B, ...OCT })).body;
    assert.equal((await publish(tokens.superAdmin, draft.report_id)).status, 403);
    assert.equal((await publish(tokens.officeHeadA, draft.report_id)).status, 403, 'another office\'s head cannot either');
    assert.equal((await publish(tokens.officeHeadB, draft.report_id)).status, 200);
    const [a] = await env.ds.query(`SELECT actor_user_id, actor_role FROM audit_log WHERE action = 'REPORT_PUBLISHED'`);
    assert.equal(a.actor_role, 'office_head');
  });

  it('a Super Admin save is a private copy: it never touches, blocks or joins the office\'s official line', async () => {
    await seed();
    const headDraft = (await generate(tokens.officeHeadA)).body;
    const copy = (await generate(tokens.superAdmin)).body; // same office and period as the Office Head's draft
    assert.equal(copy.private_copy, true);
    assert.notEqual(copy.report_id, headDraft.report_id, 'the copy has its own row');
    const [headRow] = await env.ds.query('SELECT generated_by, owner_id FROM reports WHERE report_id = $1', [headDraft.report_id]);
    assert.equal(headRow.generated_by, USERS.headA, 'the Office Head\'s draft was not overwritten');
    assert.equal(headRow.owner_id, null);

    // Nobody but its owner sees it; the Office Head cannot publish it.
    for (const token of [tokens.officeHeadA, tokens.executive]) {
      assert.equal((await one(token, copy.report_id)).status, 404);
      assert.equal((await list(token)).body.items.some((r) => r.report_id === copy.report_id), false);
    }
    assert.equal((await publish(tokens.officeHeadA, copy.report_id)).status, 404);
    assert.equal((await publish(tokens.superAdmin, copy.report_id)).status, 403);
    const otherAdmin = { id: randomUUID(), role: ROLES.SUPER_ADMIN };
    assert.equal(canRead(otherAdmin, { ...headRow, owner_id: USERS.adminId, status: 'DRAFT' }), false, 'another Super Admin cannot read it');
    assert.equal((await listReports(writer, otherAdmin, new URLSearchParams())).items.some((r) => r.report_id === copy.report_id), false);

    // The official report is published as usual and is the only thing the Executive sees.
    assert.equal((await publish(tokens.officeHeadA, headDraft.report_id)).status, 200);
    assert.deepEqual((await list(tokens.executive)).body.items.map((r) => r.report_id), [headDraft.report_id]);
    assert.equal((await one(tokens.officeHeadA, headDraft.report_id)).body.version, 1, 'the copy did not take a version number');

    // A published report for the same period does not block saving the copy again; it refreshes the same copy.
    const again = await generate(tokens.superAdmin);
    assert.equal(again.status, 200);
    assert.equal(again.body.report_id, copy.report_id);
    const adminItems = (await list(tokens.superAdmin)).body.items.map((r) => r.report_id).sort();
    assert.deepEqual(adminItems, [copy.report_id, headDraft.report_id].sort(), 'the Super Admin sees published reports plus their own copy');

    // The owner downloads and deletes it.
    const csv = await csvRoute(req('GET', `/reports/${copy.report_id}/export.csv`, { token: tokens.superAdmin }), { params: Promise.resolve({ id: copy.report_id }) });
    assert.equal(csv.status, 200);
    assert.equal((await remove(tokens.officeHeadA, copy.report_id)).status, 404);
    assert.equal((await remove(tokens.superAdmin, copy.report_id)).status, 200);

    // Whole Office is a private copy too, and the database refuses to make any private copy official.
    const whole = (await generate(tokens.superAdmin, { wholeOffice: true, ...OCT })).body;
    assert.equal(whole.private_copy, true);
    await assert.rejects(env.ds.query(`UPDATE reports SET status = 'PUBLISHED', published_at = now(), published_by = $2 WHERE report_id = $1`, [whole.report_id, USERS.headA]), /reports_private_copy_ck/);
  });

  it('CC030 AC3: a report is Draft or Published only; a published report cannot be replaced by a new version (410)', async () => {
    const v1 = (await generate(tokens.officeHeadA)).body;
    await publish(tokens.officeHeadA, v1.report_id);
    const res = await newVersion(tokens.officeHeadA, v1.report_id, { reason: 'A late entry was corrected' });
    assert.equal(res.status, 410);
    assert.equal(res.body.error?.code ?? res.body.code, 'REPORT_CORRECTION_DISABLED');
    assert.equal((await newVersion(tokens.superAdmin, v1.report_id, { reason: 'x' })).status, 403);
    assert.equal((await newVersion(tokens.officeStaffA, v1.report_id, { reason: 'x' })).status, 403);
    assert.equal((await newVersion(null, v1.report_id, { reason: 'x' })).status, 401);
    assert.equal((await one(tokens.officeHeadA, v1.report_id)).body.status, 'PUBLISHED', 'nothing changed');
    const rows = await env.ds.query('SELECT status FROM reports');
    assert.deepEqual(rows.map((r) => r.status), ['PUBLISHED']);
  });

  it('CC031: who reads what', async () => {
    const a = (await generate(tokens.officeHeadA)).body;
    const b = (await generate(tokens.officeHeadB, { officeId: OFFICE_B, ...OCT })).body;
    await publish(tokens.officeHeadA, a.report_id);
    // Executive: published only, every office, with publisher name.
    assert.deepEqual((await list(tokens.executive)).body.items.map((r) => r.report_id), [a.report_id]);
    const seen = (await one(tokens.executive, a.report_id)).body;
    assert.equal(seen.status, 'PUBLISHED');
    assert.ok(!('published_by' in seen) && 'published_by_name' in seen);
    assert.equal((await one(tokens.executive, b.report_id)).status, 404); // a draft does not exist for them
    // Super Admin: published reports of every office only; a draft does not exist for them either.
    assert.deepEqual((await list(tokens.superAdmin)).body.items.map((r) => r.report_id), [a.report_id]);
    assert.equal((await one(tokens.superAdmin, b.report_id)).status, 404);
    assert.equal((await csvRoute(req('GET', `/reports/${b.report_id}/export.csv`, { token: tokens.superAdmin }), { params: Promise.resolve({ id: b.report_id }) })).status, 404, 'a draft cannot be exported either');
    await publish(tokens.officeHeadB, b.report_id);
    assert.equal((await list(tokens.executive)).body.total, 2);
    assert.equal((await list(tokens.superAdmin)).body.total, 2);
    assert.equal((await one(tokens.superAdmin, b.report_id)).status, 200);
    // Office Head: own office only (drafts too), another office is hidden or refused.
    const c = (await generate(tokens.officeHeadA, { officeId: OFFICE_A, periodType: 'monthly', date: '2026-09-10' })).body;
    assert.deepEqual((await list(tokens.officeHeadA)).body.items.map((r) => r.office_id).filter((v, i, all) => all.indexOf(v) === i), [OFFICE_A]);
    assert.equal((await list(tokens.officeHeadA)).body.items.some((r) => r.report_id === c.report_id && r.status === 'DRAFT'), true);
    assert.equal((await one(tokens.officeHeadA, b.report_id)).status, 404);
    assert.equal((await list(tokens.officeHeadA, `?office_id=${OFFICE_B}`)).status, 403);
    // Office Staff: 403 (switch off). Unknown id: 404.
    assert.equal((await list(tokens.officeStaffA)).status, 403);
    assert.equal((await one(tokens.officeStaffA, a.report_id)).status, 403);
    assert.equal((await one(tokens.superAdmin, randomUUID())).status, 404);
    // Filters and paging.
    assert.equal((await list(tokens.superAdmin, '?status=PUBLISHED&period_type=custom')).body.total, 2);
    assert.equal((await list(tokens.superAdmin, '?page_size=1')).body.items.length, 1);
    assert.equal((await list(tokens.superAdmin, '?status=bogus')).status, 400);
  });

  it('filters both report kinds by office, type and status before pagination without widening access', async () => {
    const a = (await generate(tokens.officeHeadA)).body;
    const b = (await generate(tokens.officeHeadB, { officeId: OFFICE_B, ...OCT })).body;
    await publish(tokens.officeHeadA, a.report_id);
    await publish(tokens.officeHeadB, b.report_id);
    const pa = randomUUID(); const pb = randomUUID(); const draft = randomUUID();
    const ids = [pa, pb, draft];
    try {
      for (const [id, office, state] of [[pa, OFFICE_A, 'PUBLISHED'], [pb, OFFICE_B, 'PUBLISHED'], [draft, OFFICE_A, 'DRAFT']]) {
        await env.ds.query(`INSERT INTO personal_reports (report_id, office_id, person_id, person_name, kind, period_from, period_to, status, figures, generated_at, published_at) VALUES ($1,$2,$3,'Test','transaction','2026-10-01','2026-10-31',$4,'{}'::jsonb,now(),$5)`, [id, office, randomUUID(), state, state === 'PUBLISHED' ? new Date() : null]);
      }
      const filtered = await list(tokens.superAdmin, `?office_id=${OFFICE_A}`);
      assert.equal(filtered.body.total, 2);
      assert.deepEqual(new Set(filtered.body.items.map((r) => r.report_id)), new Set([a.report_id, pa]));
      const transaction = await list(tokens.superAdmin, `?office_id=${OFFICE_A}&report_type=transaction`);
      assert.equal(transaction.body.total, 1);
      assert.deepEqual(transaction.body.items.map((r) => r.report_id), [pa]);
      const office = await list(tokens.superAdmin, `?office_id=${OFFICE_A}&report_type=service_transaction`);
      assert.equal(office.body.total, 1);
      assert.deepEqual(office.body.items.map((r) => r.report_id), [a.report_id]);
      assert.equal((await list(tokens.superAdmin, `?office_id=${OFFICE_A}&report_type=transaction&status=DRAFT`)).body.total, 0);
      assert.equal((await list(tokens.superAdmin, `?office_id=${OFFICE_A}&page_size=1`)).body.total, 2);
      assert.deepEqual((await list(tokens.officeHeadA, '?report_type=transaction')).body.items.map((r) => r.report_id), [pa]);
      assert.equal((await list(tokens.officeHeadA, `?office_id=${OFFICE_B}&report_type=transaction`)).status, 403);
      assert.equal((await list(tokens.superAdmin, '?report_type=bogus')).status, 400);
      const missingOffice = await listReports(writer, { role: ROLES.OFFICE_HEAD, officeId: null }, new URLSearchParams({ report_type: 'transaction' }));
      assert.equal(missingOffice.total, 0);
      assert.deepEqual(missingOffice.items, []);
    } finally { await env.ds.query('DELETE FROM personal_reports WHERE report_id = ANY($1::uuid[])', [ids]); }
  });

  it('includes published person reports for Super Admin only and keeps drafts private', async () => {
    const personA = randomUUID(); const personB = randomUUID(); const draft = randomUUID();
    const ids = [personA, personB, draft];
    const admin = { id: USERS.staffA, role: ROLES.SUPER_ADMIN };
    const head = { id: USERS.staffA, role: ROLES.OFFICE_HEAD, officeId: OFFICE_A };
    try {
      for (const [id, office, status] of [[personA, OFFICE_A, 'PUBLISHED'], [personB, OFFICE_B, 'PUBLISHED'], [draft, OFFICE_A, 'DRAFT']]) {
        await env.ds.query(`INSERT INTO personal_reports (report_id, office_id, person_id, person_name, kind, period_from, period_to, status, figures, generated_at, published_at) VALUES ($1,$2,$3,'Test','person','2026-10-01','2026-10-31',$4,'{}'::jsonb,now(),$5)`, [id, office, randomUUID(), status, status === 'PUBLISHED' ? new Date() : null]);
      }
      const all = await listReports(writer, admin, new URLSearchParams({ report_type: 'person', page_size: '1' }));
      assert.equal(all.total, 2);
      assert.equal(all.items.length, 1);
      assert.equal(all.items[0].kind, 'person');
      const filtered = await listReports(writer, admin, new URLSearchParams({ report_type: 'person', office_id: OFFICE_A }));
      assert.deepEqual(filtered.items.map((row) => row.report_id), [personA]);
      assert.equal((await listReports(writer, admin, new URLSearchParams())).items.some((row) => row.report_id === personB), true);
      assert.equal((await listReports(writer, admin, new URLSearchParams({ report_type: 'person', status: 'DRAFT' }))).total, 0);
      assert.equal((await listReports(writer, admin, new URLSearchParams({ report_type: 'person', period_type: 'custom' }))).total, 0);
      assert.equal((await fetchPersonalReport(writer, admin, personA)).kind, 'person');
      await assert.rejects(fetchPersonalReport(writer, admin, draft), (e) => e.status === 404);
      await assert.rejects(fetchPersonalReport(writer, head, personA), (e) => e.status === 404);
      await assert.rejects(listReports(writer, head, new URLSearchParams({ report_type: 'person' })), (e) => e.status === 403);
      assert.equal((await listReports(writer, head, new URLSearchParams())).items.some((row) => ids.includes(row.report_id)), false);
    } finally { await env.ds.query('DELETE FROM personal_reports WHERE report_id = ANY($1::uuid[])', [ids]); }
  });

  it('CC031: a report holds no per-staff figures', async () => {
    await seed();
    const draft = (await generate(tokens.officeHeadA)).body;
    assert.doesNotMatch(JSON.stringify(draft.figures), new RegExp(USERS.staffA));
    assert.ok(!JSON.stringify(draft.figures).includes('user_id'));
  });

  it('AC4: the CSV has a BOM, accents, MM/DD/YYYY and the same numbers', async () => {
    await seed();
    const draft = (await generate(tokens.officeHeadA)).body;
    const response = await csvRoute(req('GET', `/reports/${draft.report_id}/export.csv`, { token: tokens.officeHeadA }), { params: Promise.resolve({ id: draft.report_id }) });
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /text\/csv; charset=utf-8/);
    const bytes = new Uint8Array(await response.arrayBuffer());
    assert.deepEqual([...bytes.slice(0, 3)], [0xef, 0xbb, 0xbf]);
    const text = new TextDecoder().decode(bytes);
    assert.match(text, /Número de matrícula \(ñ é\)/);
    assert.match(text, /10\/01\/2026,10\/31\/2026/);
    const lines = text.replace(BOM, '').trim().split('\r\n');
    assert.equal(lines.length, 1 + 2 + 1); // header, two services, total
    const total = lines.at(-1).split(',');
    assert.equal(total[7], String(draft.figures.total.received));
    assert.equal(total[11], String(draft.figures.total.results.on_time_rate));
    const stranger = await csvRoute(req('GET', `/reports/${draft.report_id}/export.csv`, { token: tokens.officeHeadB }), { params: Promise.resolve({ id: draft.report_id }) });
    assert.equal(stranger.status, 404);
  });

  it('UAT-08: Excel and Word downloads are real files with the right type and name, for the office head; a stranger gets 404', async () => {
    await seed();
    const draft = (await generate(tokens.officeHeadA)).body;
    const get = (route, ext, token) => route(req('GET', `/reports/${draft.report_id}/export.${ext}`, { token }), { params: Promise.resolve({ id: draft.report_id }) });
    for (const [route, ext, type, part] of [[xlsxRoute, 'xlsx', 'spreadsheetml.sheet', 'xl/workbook.xml'], [docxRoute, 'docx', 'wordprocessingml.document', 'word/document.xml']]) {
      const response = await get(route, ext, tokens.officeHeadA);
      assert.equal(response.status, 200);
      assert.match(response.headers.get('content-type'), new RegExp(type));
      assert.match(response.headers.get('content-disposition'), new RegExp(`^attachment; filename="CCCMS_Report_Office_of_Student_Affairs_\\d{8}\\.${ext}"$`));
      assert.equal(response.headers.get('cache-control'), 'no-store');
      const bytes = Buffer.from(await response.arrayBuffer());
      assert.equal(bytes.subarray(0, 2).toString(), 'PK');
      assert.ok(bytes.includes(part), 'the zip holds the main part');
      assert.equal((await get(route, ext, tokens.officeHeadB)).status, 404);
      assert.equal((await get(route, ext, tokens.superAdmin)).status, 404, 'a draft cannot be exported by others, the same as the CSV');
    }
  });

  it('Core down: nothing is saved', async () => {
    setNamesProvider(async () => { const { AppError } = await import('ccms-shared'); throw new AppError(503, 'CORE_UNAVAILABLE', 'down'); });
    try {
      assert.equal((await generate(tokens.officeHeadA)).status, 503);
      assert.equal((await env.ds.query('SELECT count(*)::int AS n FROM reports'))[0].n, 0);
    } finally {
      setNamesProvider(names);
    }
  });

  it('the database refuses raw deletes and the draft-only function cannot remove a published record', async () => {
    const draft = (await generate(tokens.officeHeadA)).body;
    await publish(tokens.officeHeadA, draft.report_id);
    const writerUrl = roleUrl(env.url, 'ccms_logs_writer');
    const readerUrl = roleUrl(env.url, 'ccms_oversight_app');
    const as = async (url, sql, params = []) => {
      const c = new pg.Client({ connectionString: url });
      await c.connect();
      try { await c.query('BEGIN'); return await c.query(sql, params); } finally { await c.query('ROLLBACK').catch(() => {}); await c.end(); }
    };
    await assert.rejects(as(writerUrl, 'DELETE FROM reports'), (e) => e.code === '42501');
    assert.equal((await as(writerUrl, 'SELECT delete_draft_report($1) AS deleted', [draft.report_id])).rows[0].deleted, false);
    await assert.rejects(as(readerUrl, `UPDATE reports SET status = 'DRAFT'`), (e) => e.code === '42501');
    assert.equal((await as(readerUrl, 'SELECT count(*)::int AS n FROM reports')).rows[0].n, 1);
    // Two published reports for one office and period cannot exist.
    await assert.rejects(
      as(writerUrl, `INSERT INTO reports (report_id, office_id, period_type, period_from, period_to, version, status, figures, generated_by, published_by, published_at)
        VALUES (gen_random_uuid(), $1, 'custom', '2026-10-01', '2026-10-31', 9, 'PUBLISHED', '{}', $2, $2, now())`, [OFFICE_A, USERS.headA]),
      (e) => e.code === '23505',
    );
    // A published report must say who published it; a draft must not carry a publish time.
    await assert.rejects(as(writerUrl, `UPDATE reports SET published_by = NULL`), (e) => e.code === '23514');
    await assert.rejects(as(writerUrl, `UPDATE reports SET status = 'LIVE'`), (e) => e.code === '23514');
  });
});

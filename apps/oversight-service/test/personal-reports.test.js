// Reports-module plan: personal_reports (kind 'person' = Report by Person, kind 'transaction' = the Office Staff
// Transaction Report) on a real database, as the restricted runtime role.
import { strict as assert } from 'node:assert';
import { after, before, beforeEach, describe, it } from 'node:test';
import { GET as listRoute, POST as saveRoute } from '../src/app/api/reports/personal/route.js';
import { DELETE as deleteRoute, GET as oneRoute } from '../src/app/api/reports/personal/[id]/route.js';
import { POST as publishRoute } from '../src/app/api/reports/personal/[id]/publish/route.js';
import { PUT as windowRoute } from '../src/app/api/reports/submission-window/route.js';
import { GET as officeReportsRoute } from '../src/app/api/reports/route.js';
import { GET as notificationRoute } from '../src/app/api/analytics/notifications/route.js';
import { setNamesProvider } from '../src/modules/reports/names.js';
import { previewPersonalReport, savePersonalDraft, setMyLogProvider, setPeopleReportProvider } from '../src/modules/reports/personal-reports.js';
import { ROLES } from 'ccms-shared';
import { setNoticeTransport, setRecipientLookup } from '../src/modules/notifications/notice-emails.js';
import { OFFICE_A, OFFICE_B, USERS, call, req, setupTestEnv, tokens } from './helpers.js';

let env;
before(async () => { env = await setupTestEnv(); });
after(async () => env?.teardown());

const MY_LOG = { header: { office_id: OFFICE_A, from: '2026-10-01', to: '2026-10-31', title: 'Transaction Report' }, totals: { transactions: 2 }, transactions: [] };
const PEOPLE = { header: { office_id: OFFICE_A }, totals: { received: 1 } };

beforeEach(() => {
  setMyLogProvider(async () => MY_LOG);
  setPeopleReportProvider(async () => PEOPLE);
});

const save = (token, body) => call(saveRoute, req('POST', '/reports/personal', { token, body }));
const list = (token, qs = '') => call(listRoute, req('GET', `/reports/personal${qs}`, { token }));
const one = (token, id) => call(oneRoute, req('GET', `/reports/personal/${id}`, { token }), { params: { id } });
const remove = (token, id) => call(deleteRoute, req('DELETE', `/reports/personal/${id}`, { token }), { params: { id } });
const publish = (token, id, body = { confirm: true }) => call(publishRoute, req('POST', `/reports/personal/${id}/publish`, { token, body }), { params: { id } });
const setWindow = (token, body) => call(windowRoute, req('PUT', '/reports/submission-window', { token, body }));

describe('personal reports: who may save and read', () => {
  it('limits alternate personal previews to the authorized staff transaction log', async (t) => {
    const previous = process.env.REPORT_FORMAT_PREVIEWS;
    t.after(() => { if (previous === undefined) delete process.env.REPORT_FORMAT_PREVIEWS; else process.env.REPORT_FORMAT_PREVIEWS = previous; });
    const body = { kind: 'transaction', from: '2026-04-01', to: '2026-04-30', preview: true };
    delete process.env.REPORT_FORMAT_PREVIEWS;
    assert.equal((await save(tokens.officeStaffA, { ...body, reportFormat: 'combined' })).status, 400);
    process.env.REPORT_FORMAT_PREVIEWS = 'true';
    assert.equal((await list(tokens.officeStaffA)).body.format_previews, true);
    for (const reportFormat of ['detailed', 'combined']) {
      const result = await save(tokens.officeStaffA, { ...body, reportFormat });
      assert.equal(result.status, 200);
      assert.equal(result.body.report_format, reportFormat);
      assert.deepEqual(result.body.transactions, MY_LOG.transactions);
      assert.match(result.body.preview_token, /^[A-Za-z0-9_-]{43}$/);
    }
    assert.equal((await save(tokens.officeHeadA, { ...body, reportFormat: 'detailed' })).status, 403);
    assert.equal((await save(tokens.officeStaffA, { ...body, reportFormat: 'invalid' })).status, 400);
    assert.equal((await save(tokens.officeStaffA, { ...body, kind: 'person', reportFormat: 'combined' })).status, 400);
    assert.equal((await save(tokens.officeStaffA, { ...body, preview: false, reportFormat: 'combined' })).status, 400);
    setMyLogProvider(async () => ({ ...MY_LOG, header: { ...MY_LOG.header, office_id: OFFICE_B } }));
    assert.equal((await save(tokens.officeStaffA, { ...body, reportFormat: 'combined' })).status, 403);
  });

  it('saves the server-owned staff preview without refetching and refuses a different owner or office', async () => {
    const actor = { id: USERS.staffA, role: ROLES.OFFICE_STAFF, officeId: OFFICE_A };
    const body = { from: '2026-04-01', to: '2026-04-30', kind: 'transaction', reportFormat: 'combined' };
    const preview = await previewPersonalReport(env.ds, actor, body, { enableDetailed: true });
    setMyLogProvider(async () => { throw new Error('must not refetch'); });
    await assert.rejects(() => savePersonalDraft(env.ds, { ...actor, id: USERS.headB }, { previewToken: preview.preview_token }, { enableDetailed: true }));
    await assert.rejects(() => savePersonalDraft(env.ds, { ...actor, officeId: OFFICE_B }, { previewToken: preview.preview_token }, { enableDetailed: true }));
    const saved = await savePersonalDraft(env.ds, actor, { previewToken: preview.preview_token }, { enableDetailed: true });
    assert.deepEqual(saved.figures, preview.figures);
    assert.equal(saved.figures.report_format, 'combined');
  });
  it('Office Staff saves a draft; Office Head and Super Admin are refused', async () => {
    const mine = await save(tokens.officeStaffA, { from: '2026-10-01', to: '2026-10-31', kind: 'transaction' });
    assert.equal(mine.status, 200);
    assert.equal(mine.body.status, 'DRAFT');
    assert.equal(mine.body.kind, 'transaction');
    assert.equal((await save(tokens.officeHeadA, { from: '2026-10-01', to: '2026-10-31' })).status, 403);
    assert.equal((await save(tokens.superAdmin, { from: '2026-10-01', to: '2026-10-31' })).status, 403);
  });

  it('a bad range is rejected before any figures are fetched', async () => {
    assert.equal((await save(tokens.officeStaffA, { from: '2026-10-31', to: '2026-10-01' })).status, 400);
  });

  it('reopens an existing historical snapshot without changing its originally saved range', async () => {
    const saved = await save(tokens.officeStaffA, { from: '2026-10-01', to: '2026-10-31', kind: 'transaction' });
    await env.ds.query("UPDATE personal_reports SET period_to = '2099-12-31' WHERE report_id = $1", [saved.body.report_id]);
    try {
      const reopened = await one(tokens.officeStaffA, saved.body.report_id);
      assert.equal(reopened.body.from, '2026-10-01');
      assert.equal(reopened.body.to, '2099-12-31');
      assert.equal((await env.ds.query('SELECT period_to::text AS value FROM personal_reports WHERE report_id = $1', [saved.body.report_id]))[0].value, '2099-12-31');
    } finally {
      await env.ds.query("UPDATE personal_reports SET period_to = '2026-10-31' WHERE report_id = $1", [saved.body.report_id]);
    }
  });

  it('only the owner reads their own report; a role that cannot use this route at all is refused outright', async () => {
    const draft = (await save(tokens.officeStaffA, { from: '2026-11-01', to: '2026-11-30', kind: 'transaction' })).body;
    assert.equal((await one(tokens.officeStaffA, draft.report_id)).status, 200);
    assert.equal((await one(tokens.officeHeadA, draft.report_id)).status, 404);
    assert.equal((await one(tokens.superAdmin, draft.report_id)).status, 404);
  });
});


describe('personal reports: kind keeps Report by Person and Transaction Report independent', () => {
  it('the same person and period can hold one draft of each kind at once', async () => {
    const person = await save(tokens.officeStaffA, { from: '2026-09-01', to: '2026-09-30', kind: 'person' });
    const txn = await save(tokens.officeStaffA, { from: '2026-09-01', to: '2026-09-30', kind: 'transaction' });
    assert.equal(person.status, 200);
    assert.equal(txn.status, 200);
    assert.notEqual(person.body.report_id, txn.body.report_id);
    const items = (await list(tokens.officeStaffA, '?status=DRAFT')).body.items;
    assert.ok(items.some((r) => r.report_id === person.body.report_id && r.kind === 'person'));
    assert.ok(items.some((r) => r.report_id === txn.body.report_id && r.kind === 'transaction'));
  });
});

describe('personal reports: retry-safety (no duplicate records)', () => {
  it('saving again with no reportId for the same period and kind updates the same draft, not a second one', async () => {
    const first = await save(tokens.officeStaffA, { from: '2026-08-01', to: '2026-08-31', kind: 'transaction' });
    const retry = await save(tokens.officeStaffA, { from: '2026-08-01', to: '2026-08-31', kind: 'transaction' });
    assert.equal(retry.status, 200);
    assert.equal(retry.body.report_id, first.body.report_id, 'a bare retry (lost response, no report_id yet) converges on the same row');
    const items = (await list(tokens.officeStaffA, '?kind=transaction&status=DRAFT')).body.items.filter((r) => r.from === '2026-08-01' && r.to === '2026-08-31');
    assert.equal(items.length, 1);
  });

  it('saving with an explicit reportId updates that exact record, even across a changed period', async () => {
    const draft = (await save(tokens.officeStaffA, { from: '2026-07-01', to: '2026-07-31', kind: 'transaction' })).body;
    const resaved = await save(tokens.officeStaffA, { from: '2026-07-01', to: '2026-07-15', kind: 'transaction', reportId: draft.report_id });
    assert.equal(resaved.status, 200);
    assert.equal(resaved.body.report_id, draft.report_id);
    assert.equal(resaved.body.to, '2026-07-15');
  });

  it('lists saved drafts and published reports by generation time rather than reporting period, and publish preserves the timestamp', async () => {
    const newerPeriod = (await save(tokens.officeStaffA, { from: '2025-12-01', to: '2025-12-31', kind: 'person' })).body;
    await env.ds.query(`UPDATE personal_reports SET generated_at = '2099-01-01T00:00:00.000Z' WHERE report_id = $1`, [newerPeriod.report_id]);
    const beforePublish = (await one(tokens.officeStaffA, newerPeriod.report_id)).body;
    const published = await publish(tokens.officeStaffA, newerPeriod.report_id);
    assert.equal(published.body.generated_at, beforePublish.generated_at, 'publishing updates the same row without re-stamping Generated');

    // Saved later, but for an older period: chronological generation order puts this draft first.
    const olderPeriod = (await save(tokens.officeStaffA, { from: '2025-01-01', to: '2025-01-31', kind: 'person' })).body;
    await env.ds.query(`UPDATE personal_reports SET generated_at = '2099-01-02T00:00:00.000Z' WHERE report_id = $1`, [olderPeriod.report_id]);

    const items = (await list(tokens.officeStaffA)).body.items;
    assert.deepEqual(items.slice(0, 2).map((row) => row.report_id), [olderPeriod.report_id, newerPeriod.report_id]);
    assert.deepEqual(items.slice(0, 2).map((row) => row.status), ['DRAFT', 'PUBLISHED']);
    assert.equal(items[0].generated_at, '2099-01-02T00:00:00.000Z');
  });

  it('allows multiple overlapping drafts when dates differ, handles concurrent multi-tab saves, filters by exact range, and reports conflicts on moving onto another draft', async () => {
    const d1 = await save(tokens.officeStaffA, { from: ' 2025-12-01 ', to: '2025-12-10', kind: 'transaction' });
    const d2 = await save(tokens.officeStaffA, { from: '2025-12-05', to: '2025-12-15', kind: 'transaction' });
    assert.equal(d1.status, 200);
    assert.equal(d2.status, 200);
    assert.notEqual(d1.body.report_id, d2.body.report_id);

    const exact = await list(tokens.officeStaffA, '?kind=transaction&status=DRAFT&from=2025-12-05&to=2025-12-15');
    assert.equal(exact.status, 200);
    assert.equal(exact.body.items.length, 1);
    assert.equal(exact.body.items[0].report_id, d2.body.report_id);
    assert.equal((await list(tokens.officeStaffA, '?from=bad-date')).status, 400);

    // Concurrent multi-tab first save for identical range converges atomically onto a single DRAFT row.
    const [tabA, tabB] = await Promise.all([
      save(tokens.officeStaffA, { from: '2025-12-11', to: '2025-12-20', kind: 'transaction' }),
      save(tokens.officeStaffA, { from: '2025-12-11', to: '2025-12-20', kind: 'transaction' }),
    ]);
    assert.equal(tabA.status, 200);
    assert.equal(tabB.status, 200);
    assert.equal(tabA.body.report_id, tabB.body.report_id);
    const matching = (await list(tokens.officeStaffA, '?kind=transaction&status=DRAFT&from=2025-12-11&to=2025-12-20')).body.items;
    assert.equal(matching.length, 1);

    // Moving an existing draft onto another draft's dates returns 409 PERSONAL_REPORT_DRAFT_EXISTS naming that draft.
    const conflict = await save(tokens.officeStaffA, { from: '2025-12-01', to: '2025-12-10', kind: 'transaction', reportId: d2.body.report_id });
    assert.equal(conflict.status, 409);
    assert.equal(conflict.body.error.code, 'PERSONAL_REPORT_DRAFT_EXISTS');
    assert.equal(conflict.body.error.details.existing_report_id, d1.body.report_id);
  });
});

describe('personal reports: deleting drafts', () => {
  it('lets the owner discard a draft, and refuses deletion after publish', async () => {
    const draft = (await save(tokens.officeStaffA, { from: '2025-12-01', to: '2025-12-31', kind: 'transaction' })).body;
    assert.equal((await remove(tokens.officeHeadA, draft.report_id)).status, 403, 'only the owning Office Staff member may delete this personal draft');
    const deleted = await remove(tokens.officeStaffA, draft.report_id);
    assert.equal(deleted.status, 200);
    assert.deepEqual(deleted.body, { report_id: draft.report_id, deleted: true });
    assert.equal((await one(tokens.officeStaffA, draft.report_id)).status, 404);
    const audit = await env.ds.query("SELECT before_value, after_value FROM audit_log WHERE action = 'STAFF_REPORT_DRAFT_DELETED' AND entity_id = $1", [draft.report_id]);
    assert.equal(audit[0].before_value.status, 'DRAFT');
    assert.equal(audit[0].after_value.deleted, true);

    const published = (await save(tokens.officeStaffA, { from: '2025-11-01', to: '2025-11-30', kind: 'transaction' })).body;
    await env.ds.query("UPDATE personal_reports SET status = 'PUBLISHED', published_at = now() WHERE report_id = $1", [published.report_id]);
    const refused = await remove(tokens.officeStaffA, published.report_id);
    assert.equal(refused.status, 409);
    assert.equal(refused.body.error.code, 'REPORT_NOT_A_DRAFT');
    assert.equal((await one(tokens.officeStaffA, published.report_id)).body.status, 'PUBLISHED');
  });
});

describe('personal reports: publish - Report by Person is never window-checked', () => {
  it('Upload (kind person) succeeds with no submission window configured at all', async () => {
    const draft = (await save(tokens.officeStaffA, { from: '2026-06-01', to: '2026-06-30', kind: 'person' })).body;
    const done = await publish(tokens.officeStaffA, draft.report_id);
    assert.equal(done.status, 200);
    assert.equal(done.body.status, 'PUBLISHED');
  });

  it('Publish needs confirm: true', async () => {
    const draft = (await save(tokens.officeStaffA, { from: '2026-06-01', to: '2026-06-02', kind: 'person' })).body;
    assert.equal((await publish(tokens.officeStaffA, draft.report_id, {})).status, 400);
  });
});

describe('personal reports: publish - the Transaction Report is gated by the submission window', () => {
  it('no window configured: Publish is refused, the draft is left intact', async () => {
    const draft = (await save(tokens.officeStaffA, { from: '2026-05-01', to: '2026-05-31', kind: 'transaction' })).body;
    const refused = await publish(tokens.officeStaffA, draft.report_id);
    assert.equal(refused.status, 409);
    assert.equal(refused.body.error.code, 'SUBMISSION_WINDOW_CLOSED');
    assert.equal((await one(tokens.officeStaffA, draft.report_id)).body.status, 'DRAFT');
  });

  it('a closed (past) window also refuses Publish', async () => {
    await setWindow(tokens.superAdmin, { officeId: OFFICE_A, opensAt: '2020-01-01T00:00:00Z', closesAt: '2020-01-02T00:00:00Z' });
    const draft = (await save(tokens.officeStaffA, { from: '2026-04-01', to: '2026-04-30', kind: 'transaction' })).body;
    assert.equal((await publish(tokens.officeStaffA, draft.report_id)).status, 409);
  });

  it('an open window lets Publish succeed, and leaves exactly one personal_reports row', async () => {
    const now = new Date();
    await setWindow(tokens.superAdmin, { officeId: OFFICE_A, opensAt: new Date(now.getTime() - 60_000).toISOString(), closesAt: new Date(now.getTime() + 60 * 60_000).toISOString(), version: 1 });
    const draft = (await save(tokens.officeStaffA, { from: '2026-03-01', to: '2026-03-31', kind: 'transaction' })).body;
    const done = await publish(tokens.officeStaffA, draft.report_id);
    assert.equal(done.status, 200);
    assert.equal(done.body.status, 'PUBLISHED');
    const [{ n }] = await env.ds.query('SELECT count(*)::int AS n FROM personal_reports WHERE report_id = $1', [draft.report_id]);
    assert.equal(n, 1);
  });

  it('retrying Publish after it already succeeded is a safe no-op, not an error', async () => {
    const now = new Date();
    await setWindow(tokens.superAdmin, { officeId: OFFICE_A, opensAt: new Date(now.getTime() - 60_000).toISOString(), closesAt: new Date(now.getTime() + 60 * 60_000).toISOString(), version: 2 });
    const draft = (await save(tokens.officeStaffA, { from: '2026-02-01', to: '2026-02-28', kind: 'transaction' })).body;
    const first = await publish(tokens.officeStaffA, draft.report_id);
    const retry = await publish(tokens.officeStaffA, draft.report_id);
    assert.equal(first.status, 200);
    assert.equal(retry.status, 200);
    assert.equal(retry.body.status, 'PUBLISHED');
    assert.equal(retry.body.published_at, first.body.published_at, 'the retry does not re-stamp published_at');
  });
});

describe('published staff reports and recipient notices', () => {
  it('scopes the list, direct view and one retry-safe notice to the correct roles', async () => {
    setNamesProvider(async () => ({ officeName: 'Academic Office', services: new Map() }));
    try {
      const now = new Date();
      const current = await env.ds.query('SELECT version FROM submission_windows WHERE office_id = $1', [OFFICE_A]);
      const body = { officeId: OFFICE_A, opensAt: new Date(now.getTime() - 60_000).toISOString(), closesAt: new Date(now.getTime() + 3600000).toISOString() };
      if (current.length) body.version = current[0].version;
      assert.equal((await setWindow(tokens.superAdmin, body)).status, 200);
      const draft = (await save(tokens.officeStaffA, { from: '2025-01-01', to: '2025-01-31', kind: 'transaction' })).body;
      const notices = async (token) => (await call(notificationRoute, req('GET', '/analytics/notifications', { token }))).body.items.filter((item) => item.key === `staff_report:${draft.report_id}`);
      assert.equal((await notices(tokens.officeHeadA)).length, 0);
      assert.equal((await one(tokens.officeHeadA, draft.report_id)).status, 404);
      assert.equal((await publish(tokens.officeStaffA, draft.report_id)).status, 200);
      assert.equal((await publish(tokens.officeStaffA, draft.report_id)).status, 200);
      for (const token of [tokens.officeHeadA, tokens.superAdmin]) {
        const listing = await call(officeReportsRoute, req('GET', '/reports', { token }));
        assert.ok(listing.body.items.some((item) => item.report_id === draft.report_id && item.kind === 'transaction'));
        assert.equal((await one(token, draft.report_id)).status, 200);
        const items = await notices(token);
        assert.equal(items.length, 1);
        assert.match(items[0].text, /Academic Office/);
        assert.equal(items[0].href, `/reports/view?personal=${draft.report_id}`);
      }
      assert.equal((await one(tokens.officeHeadB, draft.report_id)).status, 404);
      assert.ok(!(await list(tokens.officeHeadB)).body.items.some((item) => item.report_id === draft.report_id));
      assert.equal((await notices(tokens.officeHeadB)).length, 0);
      const [{ n }] = await env.ds.query("SELECT count(*)::int AS n FROM audit_log WHERE entity_id = $1 AND action = 'STAFF_REPORT_PUBLISHED'", [draft.report_id]);
      assert.equal(n, 1);
      const older = (await save(tokens.officeStaffA, { from: '2024-01-01', to: '2024-01-31', kind: 'transaction' })).body;
      await env.ds.query("UPDATE personal_reports SET status = 'PUBLISHED', published_at = now() WHERE report_id = $1", [older.report_id]);
      for (const token of [tokens.officeHeadA, tokens.superAdmin]) {
        assert.ok((await list(token)).body.items.some((item) => item.report_id === older.report_id));
        assert.equal((await one(token, older.report_id)).status, 200);
      }
    } finally {
      setNamesProvider(null);
    }
  });
});

it('saves and publishes each staff format from its own frozen preview', async (t) => {
  const previous = process.env.REPORT_FORMAT_PREVIEWS;
  t.after(() => { if (previous === undefined) delete process.env.REPORT_FORMAT_PREVIEWS; else process.env.REPORT_FORMAT_PREVIEWS = previous; });
  process.env.REPORT_FORMAT_PREVIEWS = 'true';
  const [schedule] = await env.ds.query('SELECT version FROM submission_windows WHERE office_id = $1', [OFFICE_A]);
  const window = await setWindow(tokens.superAdmin, { officeId: OFFICE_A, version: schedule?.version,
    opensAt: new Date(Date.now() - 60000).toISOString(), closesAt: new Date(Date.now() + 3600000).toISOString() });
  assert.equal(window.status, 200);
  for (const [i, reportFormat] of ['summary', 'detailed', 'combined'].entries()) {
    const date = '2026-02-0' + (i + 1);
    const log = { ...MY_LOG, header: { ...MY_LOG.header, from: date, to: date },
      totals: { transactions: 1 }, transactions: [{ tracking_no: 'REF-1', service_name: 'Clearance' }] };
    setMyLogProvider(async () => log);
    const result = await save(tokens.officeStaffA, { kind: 'transaction', from: date, to: date, reportFormat, preview: true });
    assert.equal(result.status, 200);
    const { preview_token, ...snapshot } = result.body;
    setMyLogProvider(async () => { throw new Error('saving must use the frozen snapshot'); });
    const draft = await save(tokens.officeStaffA, { previewToken: preview_token, figures: { transactions: [] } });
    assert.equal(draft.status, 200);
    assert.deepEqual(draft.body.figures, snapshot);
    assert.equal((await publish(tokens.officeStaffA, draft.body.report_id, { confirm: true, expectedSnapshotId: 'a different preview' })).status, 409);
    assert.equal((await one(tokens.officeHeadA, draft.body.report_id)).status, 404);
    assert.equal((await publish(tokens.officeStaffA, draft.body.report_id, { confirm: true, expectedSnapshotId: snapshot.snapshot_id })).status, 200);
    const retry = await save(tokens.officeStaffA, { previewToken: preview_token });
    assert.equal(retry.body.report_id, draft.body.report_id);
    assert.equal(retry.body.status, 'PUBLISHED');
    for (const token of [tokens.officeStaffA, tokens.officeHeadA, tokens.superAdmin]) {
      const reopened = await one(token, draft.body.report_id);
      assert.equal(reopened.status, 200);
      assert.deepEqual(reopened.body.figures, snapshot);
    }
    assert.equal((await one(tokens.officeHeadB, draft.body.report_id)).status, 404);
    const metadata = (await list(tokens.officeStaffA, '?metadata_only=true&from=' + date + '&to=' + date)).body.items[0];
    assert.equal(metadata.report_format, reportFormat);
    assert.equal(metadata.figures, undefined);
  }
});

describe('REV-06: the Office Head is emailed when a staff report is published', () => {
  it('queues one email for the Office Head of the report office after the publish, and never again on a retried publish', async () => {
    const headId = '99999999-9999-4999-8999-999999999999';
    const sent = [];
    setRecipientLookup(async (query) => (query.officeId === OFFICE_A ? [{ account_id: headId, role: ROLES.OFFICE_HEAD, office_id: OFFICE_A, email: 'head@pup.example.edu', email_enabled: {} }] : []));
    setNoticeTransport({ configured: true, idempotent: true, async send(message) { sent.push(message); return { providerMessageId: 'm-1' }; } });
    setNamesProvider(async () => ({ officeName: 'Academic Office', services: new Map() }));
    process.env.PUBLIC_BASE_URL = 'https://ccms.example.test';
    try {
      const now = new Date();
      const current = await env.ds.query('SELECT version FROM submission_windows WHERE office_id = $1', [OFFICE_A]);
      const body = { officeId: OFFICE_A, opensAt: new Date(now.getTime() - 60_000).toISOString(), closesAt: new Date(now.getTime() + 3600000).toISOString() };
      if (current.length) body.version = current[0].version;
      assert.equal((await call(windowRoute, req('PUT', '/reports/submission-window', { token: tokens.superAdmin, body }))).status, 200);
      const draft = (await call(saveRoute, req('POST', '/reports/personal', { token: tokens.officeStaffA, body: { from: '2023-03-01', to: '2023-03-31', kind: 'transaction' } }))).body;
      const publishOnce = () => call(publishRoute, req('POST', `/reports/personal/${draft.report_id}/publish`, { token: tokens.officeStaffA, body: { confirm: true } }), { params: { id: draft.report_id } });
      assert.equal((await publishOnce()).status, 200);
      const end = Date.now() + 4000;
      let rows = [];
      while (Date.now() < end && !rows.length) { rows = await env.ds.query('SELECT * FROM notice_emails WHERE notice_key = $1', [`staff_report:${draft.report_id}`]); if (!rows.length) await new Promise((r) => setTimeout(r, 25)); }
      assert.equal(rows.length, 1);
      assert.equal(rows[0].recipient_account_id, headId);
      assert.equal(rows[0].notice_type, 'STAFF_REPORT');
      assert.equal((await publishOnce()).status, 200);
      await new Promise((r) => setTimeout(r, 150));
      assert.equal((await env.ds.query('SELECT 1 FROM notice_emails WHERE notice_key = $1', [`staff_report:${draft.report_id}`])).length, 1);
    } finally {
      setRecipientLookup(null); setNoticeTransport(null); setNamesProvider(null); delete process.env.PUBLIC_BASE_URL;
    }
  });
});

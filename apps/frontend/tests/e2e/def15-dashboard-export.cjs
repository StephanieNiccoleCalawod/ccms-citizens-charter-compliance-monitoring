// Browser regression test for DEF-15: dashboard Export (CSV and Print / Save as PDF).
// Every /api call is MOCKED and the session is a fake token; no backend is involved. The overview mock is passed
// through Oversight's own withDashboardExport, so the export payload has the server's real shape.
// Run:  BASE_URL=http://localhost:3100 node tests/e2e/def15-dashboard-export.cjs   (SHOTS_DIR=<folder> also saves screenshots and PDFs)
const { chromium } = require('playwright');
const fs = require('node:fs');
const path = require('node:path');
const { withDashboardExport } = require('../../../oversight-service/src/modules/insights/dashboard-export.js');

const BASE = (process.env.BASE_URL || 'http://localhost:3000').replace(/\/$/, '');
const SHOTS = process.env.SHOTS_DIR || '';
const OFFICE_A = '11111111-1111-4111-8111-111111111111';
const OFFICE_B = '22222222-2222-4222-8222-222222222222';
const SVC_A = 'aaaa1111-1111-4111-8111-111111111111';
const SVC_B = 'aaaa2222-2222-4222-8222-222222222222';

const ok = (label, cond) => { console.log((cond ? 'PASS ' : 'FAIL ') + label); if (!cond) process.exitCode = 1; };
const json = (r, status, body) => r.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const fakeJwt = (role) => `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ sub: 'u1', employee_no: 'E1', full_name: 'E2E Tester', role, office_id: role === 'super_admin' || role === 'executive' ? null : OFFICE_A })}.e2e`;
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true }); };

// Many services so the printed sheet runs past one page.
function overview(role, q) {
  const officeId = role === 'office_head' ? OFFICE_A : (q.get('office_id') || null);
  const offices = officeId ? [officeId] : [OFFICE_A, OFFICE_B];
  const services = Array.from({ length: 14 }, (_, i) => ({ service_id: i % 2 ? SVC_B : SVC_A, office_id: offices[i % offices.length], i }));
  const perf = services.map(({ service_id, office_id, i }) => ({ service_id, office_id, completed: 10 + i, judged: 10 + i, on_time: 8, on_time_rate: 80, late: 2, late_rate: 20, early: 0, early_rate: 0, average_early_margin_minutes: null, measured: 10, average_minutes: 40, median_minutes: 35, p90_minutes: 60, too_few: i === 0 }));
  const base = {
    generated_at: '2026-12-10T02:00:00.000Z', from: '2026-07-01', to: '2026-12-10', period: q.get('period') || 'half_year', period_label: null,
    scope: { kind: officeId ? 'office' : 'campus', office_id: officeId, service_id: q.get('service_id') || null },
    pulse: { open_now: 0, oldest_open_age_minutes: null, completed_today: 3, received_today: 4, on_time_rate: q.get('period') === 'monthly' ? 50 : 87.5, previous_on_time_rate: null, results: 8, previous_results: 0, trend: [{ period: '2026-11', value: 80 }, { period: '2026-12', value: null }] },
    service_performance: perf,
    heatmap: perf.map((p) => ({ service_id: p.service_id, office_id: p.office_id, completed: p.completed, late: 2, late_rate: 20, too_few: false })),
    compliance_heatmap: { rows: offices.map((office_id) => ({ office_id, cells: [{ period: '2026-12', value: 87.5 }] })) },
    charter: { services: perf.map((p) => ({ service_id: p.service_id, office_id: p.office_id, completed: p.completed, late: 2, late_rate: 20, limit_minutes: 60, median_minutes: 35, p90_minutes: 60, p90_share_of_limit: 1 })) },
    sentences: [], about: {},
  };
  return withDashboardExport(base, { role });
}

async function open(browser, role, { delayMonth = 0 } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1300, height: 1400 }, acceptDownloads: true });
  const page = await ctx.newPage();
  const log = { overviews: [], served: [] };
  await page.addInitScript(() => { window.__printed = 0; window.print = () => { window.__printed += 1; window.__printTitle = document.title; }; });
  await page.route('**/api/**', async (r) => {
    const req = r.request();
    const u = new URL(req.url());
    const p = u.pathname;
    if (p === '/api/identity/auth/refresh') return json(r, 200, { access_token: fakeJwt(role), expires_in: 900 });
    if (p === '/api/logs/analytics/insights/overview') {
      log.overviews.push(u.search);
      const body = overview(role, u.searchParams);
      if (delayMonth && u.searchParams.get('period') === 'monthly') await new Promise((done) => setTimeout(done, delayMonth));
      log.served.push(body);
      return json(r, 200, body);
    }
    if (p === '/api/catalogue/offices') return json(r, 200, { items: [{ office_id: OFFICE_A, office_code: 'CAMP-ADMIN', office_name: 'Admin Office', is_active: true }, { office_id: OFFICE_B, office_code: 'CAMP-SAS', office_name: 'Student Affairs', is_active: true }], total: 2 });
    if (p === '/api/catalogue/services') return json(r, 200, { items: [{ service_id: SVC_A, service_name: 'Clearance', office_id: OFFICE_A, is_active: true }, { service_id: SVC_B, service_name: 'Dental Consultation', office_id: OFFICE_B, is_active: true }], total: 2, page: 1, page_size: 100 });
    return json(r, 404, { error: { code: 'NOT_MOCKED', message: p } });
  });
  await ctx.addCookies([{ name: 'ccms_signed_in', value: '1', url: BASE }]);
  await page.goto(`${BASE}/`, { waitUntil: 'load', timeout: 90000 });
  await page.getByTestId('dashboard-status').waitFor({ timeout: 60000 });
  return { ctx, page, log };
}

const menu = (page) => page.getByTestId('dashboard-export-menu');
const choose = async (page, item) => { await menu(page).click(); await page.getByRole('menuitem', { name: item }).click(); };
const enabled = async (page) => menu(page).isEnabled();

(async () => {
  const browser = await chromium.launch();
  try {
    // Office Staff: no Export.
    {
      const { ctx, page } = await open(browser, 'office_staff');
      await page.waitForTimeout(1500);
      ok('Office Staff: no Export menu', (await page.getByTestId('dashboard-export').count()) === 0);
      await ctx.close();
    }
    // Super Admin and Executive: CSV equals the served payload; Print shows the same rows; a stale filter disables Export.
    for (const role of ['super_admin', 'executive']) {
      const { ctx, page, log } = await open(browser, role, { delayMonth: 2500 });
      await page.waitForFunction(() => !document.querySelector('[data-testid="dashboard-export-menu"]')?.disabled, null, { timeout: 30000 });
      ok(`${role}: Export menu shows and is enabled`, (await menu(page).innerText()).includes('Export') && await enabled(page));
      await menu(page).click();
      const items = await page.getByRole('menuitem').allInnerTexts();
      ok(`${role}: only CSV and Print / Save as PDF`, items.length === 2 && /CSV/.test(items[0]) && /Print \/ Save as PDF/.test(items[1]));
      await page.keyboard.press('Escape');
      const served = log.served.at(-1);
      const [download] = await Promise.all([page.waitForEvent('download'), choose(page, 'Download CSV (.csv)')]);
      const content = fs.readFileSync(await download.path(), 'utf8');
      ok(`${role}: CSV file equals the server's export text`, content === served.dashboard_export.csv);
      ok(`${role}: CSV file is named after filename_base`, download.suggestedFilename() === `${served.dashboard_export.filename_base}.csv`);
      if (SHOTS) fs.copyFileSync(await download.path(), path.join(SHOTS, `def15-${role}.csv`));

      await choose(page, 'Print / Save as PDF');
      await page.waitForFunction(() => window.__printed > 0, null, { timeout: 10000 });
      ok(`${role}: print uses filename_base as the document title`, (await page.evaluate(() => window.__printTitle)) === served.dashboard_export.filename_base);
      const printed = await page.getByTestId('dashboard-export-sheet').locator('tbody tr').count();
      ok(`${role}: the print sheet has every exported row`, printed === served.dashboard_export.rows.length);
      if (SHOTS) {
        await page.emulateMedia({ media: 'print' });
        await page.pdf({ path: path.join(SHOTS, `def15-${role}.pdf`), format: 'A4', printBackground: true });
        await page.emulateMedia({ media: 'screen' });
      }
      const pages = SHOTS ? (fs.readFileSync(path.join(SHOTS, `def15-${role}.pdf`), 'latin1').match(/\/Type\s*\/Page[^s]/g) || []).length : 2;
      ok(`${role}: the printed sheet runs to several pages`, pages > 1);

      // Change the period: until the new figures arrive, Export is disabled.
      await page.locator('#dashboard-period').selectOption('monthly');
      await page.waitForTimeout(300);
      ok(`${role}: Export is disabled while the old period's figures show`, !(await enabled(page)) && (await page.getByTestId('dashboard-export-reason').count()) === 1);
      await shot(page, `def15-${role}-stale`);
      await page.waitForFunction(() => !document.querySelector('[data-testid="dashboard-export-menu"]')?.disabled, null, { timeout: 30000 });
      const [monthFile] = await Promise.all([page.waitForEvent('download'), choose(page, 'Download CSV (.csv)')]);
      const monthCsv = fs.readFileSync(await monthFile.path(), 'utf8');
      ok(`${role}: the filtered export has the new period's figures`, monthCsv === log.served.at(-1).dashboard_export.csv && monthCsv.includes('"monthly"') && monthCsv.includes('"50"'));
      if (SHOTS) fs.copyFileSync(await monthFile.path(), path.join(SHOTS, `def15-${role}-month.csv`));
      await shot(page, `def15-${role}`);
      await ctx.close();
    }
    // Office Head: own office only.
    {
      const { ctx, page, log } = await open(browser, 'office_head');
      await page.waitForFunction(() => !document.querySelector('[data-testid="dashboard-export-menu"]')?.disabled, null, { timeout: 30000 });
      const [download] = await Promise.all([page.waitForEvent('download'), choose(page, 'Download CSV (.csv)')]);
      const served = log.served.at(-1).dashboard_export;
      const content = fs.readFileSync(await download.path(), 'utf8');
      ok('office_head: CSV equals the served export', content === served.csv);
      ok('office_head: every row is their own office', served.rows.every((r) => r.office_id === OFFICE_A) && !content.includes(OFFICE_B));
      if (SHOTS) fs.copyFileSync(await download.path(), path.join(SHOTS, 'def15-office_head.csv'));
      await choose(page, 'Print / Save as PDF');
      await page.waitForFunction(() => window.__printed > 0, null, { timeout: 10000 });
      const sheet = await page.getByTestId('dashboard-export-sheet').innerText();
      ok('office_head: the print sheet names their office and not another', sheet.includes('Admin Office') && !sheet.includes('Student Affairs'));
      if (SHOTS) {
        await page.emulateMedia({ media: 'print' });
        await page.pdf({ path: path.join(SHOTS, 'def15-office_head.pdf'), format: 'A4', printBackground: true });
        await page.setViewportSize({ width: 794, height: 1123 });
        await page.evaluate(() => window.scrollTo(0, 0));
        await page.waitForTimeout(300);
        await page.screenshot({ path: path.join(SHOTS, 'def15-office_head-print.png'), fullPage: false });
        await page.emulateMedia({ media: 'screen' });
      }
      await shot(page, 'def15-office_head');
      await ctx.close();
    }
  } finally {
    await browser.close();
  }
})().catch((e) => { console.error(e); process.exitCode = 1; });

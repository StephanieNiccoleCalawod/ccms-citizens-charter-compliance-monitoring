// Browser check for the dashboard filter card: one "Dashboard filters" card, a wide Period with the short term name
// (full names in the list), the dates on their own row, a toolbar that does not move while refreshing, and the
// KPI grid at 4 / 2 / 1 columns. Every /api call is MOCKED (the def15 mocks plus a term list); no backend is involved.
// Run:  BASE_URL=http://localhost:3100 node tests/e2e/dashboard-filters-layout.cjs   (SHOTS_DIR=<folder> saves screenshots)
const { chromium } = require('playwright');
const path = require('node:path');
const { withDashboardExport } = require('../../../oversight-service/src/modules/insights/dashboard-export.js');

const BASE = (process.env.BASE_URL || 'http://localhost:3000').replace(/\/$/, '');
const SHOTS = process.env.SHOTS_DIR || '';
const OFFICE_A = '11111111-1111-4111-8111-111111111111';
const ok = (label, cond) => { console.log((cond ? 'PASS ' : 'FAIL ') + label); if (!cond) process.exitCode = 1; };
const json = (r, status, body) => r.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const fakeJwt = (role) => `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ sub: 'u1', employee_no: 'E1', full_name: 'E2E Tester', role, office_id: role === 'super_admin' ? null : OFFICE_A })}.e2e`;
const TERMS = { enabled: true, state: 'OK', items: [
  { term_code: '2026-1S', term_name: 'A.Y. 2026-2027 First Semester', academic_year: '2026-2027', start_date: '2026-08-17', end_date: '2026-12-22' },
  { term_code: '2025-2S', term_name: 'A.Y. 2025-2026 Second Semester', academic_year: '2025-2026', start_date: '2026-01-19', end_date: '2026-05-30' },
] };
const overview = (role, q) => withDashboardExport({
  generated_at: '2026-12-10T02:00:00.000Z', from: q.get('from') || '2026-07-01', to: q.get('to') || '2026-12-10', period: q.get('period') || 'half_year', period_label: null,
  scope: { kind: role === 'office_head' ? 'office' : 'campus', office_id: role === 'office_head' ? OFFICE_A : null, service_id: null },
  pulse: { open_now: 2, oldest_open_age_minutes: 30, completed_today: 3, received_today: 4, on_time_rate: 87.5, previous_on_time_rate: 80, results: 8, previous_results: 6, trend: [{ period: '2026-11', value: 80 }, { period: '2026-12', value: 87.5 }] },
  service_performance: [], heatmap: [], compliance_heatmap: { rows: [] }, charter: { services: [] }, sentences: [], about: {},
}, { role });

async function open(browser, role, width) {
  const ctx = await browser.newContext({ viewport: { width, height: 1000 } });
  const page = await ctx.newPage();
  await page.route('**/api/**', async (r) => {
    const u = new URL(r.request().url());
    const p = u.pathname;
    if (p === '/api/identity/auth/refresh') return json(r, 200, { access_token: fakeJwt(role), expires_in: 900 });
    if (p === '/api/logs/analytics/insights/overview') return json(r, 200, overview(role, u.searchParams));
    if (p === '/api/calendar/terms/sms') return json(r, 200, TERMS);
    if (p === '/api/catalogue/offices') return json(r, 200, { items: [{ office_id: OFFICE_A, office_code: 'CAMP-ADMIN', office_name: 'Admin Office', is_active: true }], total: 1 });
    if (p === '/api/catalogue/services') return json(r, 200, { items: [], total: 0, page: 1, page_size: 100 });
    return json(r, 404, { error: { code: 'NOT_MOCKED', message: p } });
  });
  await ctx.addCookies([{ name: 'ccms_signed_in', value: '1', url: BASE }]);
  await page.goto(`${BASE}/`, { waitUntil: 'load', timeout: 90000 });
  await page.getByTestId('dashboard-status').waitFor({ timeout: 60000 });
  return { ctx, page };
}
const box = (page, id) => page.getByTestId(id).boundingBox();

(async () => {
  const browser = await chromium.launch();
  try {
    for (const [role, prefix] of [['super_admin', 'dashboard'], ['office_head', 'office-head']]) {
      const { ctx, page } = await open(browser, role, 1366);
      const area = page.getByTestId(`${prefix}-filter-area`);
      ok(`${role}: one filter card, no "Dashboard filters" heading`, (await area.count()) === 1 && (await area.getByText('Dashboard filters').count()) === 0);
      const select = page.getByTestId(`${prefix}-period`);
      await page.waitForFunction((id) => document.querySelectorAll(`#${id} optgroup option`).length >= 2, `${prefix}-period`, { timeout: 20000 });
      await select.selectOption('term:2026-1S');
      await page.waitForTimeout(800);
      const shown = (await page.getByTestId(`${prefix}-period-shown`).innerText()).trim();
      ok(`${role}: closed Period shows "A.Y. 2026–2027 · 1st Sem" (got "${shown}")`, shown === 'A.Y. 2026–2027 · 1st Sem');
      const shownFits = await page.getByTestId(`${prefix}-period-shown`).evaluate((e) => e.scrollWidth <= e.clientWidth);
      ok(`${role}: the short name is not cut off`, shownFits);
      const options = await select.locator('optgroup option').allInnerTexts();
      ok(`${role}: the list shows full names (${options[0]})`, options[0] === 'A.Y. 2026–2027 First Semester');
      const range = (await page.getByTestId(`${prefix}-period-range`).innerText()).trim();
      ok(`${role}: date range row "${range}"`, range === 'August 17 – December 22, 2026');
      const summary = await page.getByTestId('dashboard-period-summary').innerText();
      ok(`${role}: summary row has Selected period and Date range`, /Selected period:\s*A\.Y\. 2026–2027 · 1st Sem/.test(summary) && /Date range:/.test(summary));
      const p = await select.boundingBox();
      ok(`${role}: Period is at least 256px wide (${Math.round(p.width)})`, p.width >= 256);
      const kpis = await page.locator('[data-testid="kpi-grid"] > *, [data-testid="office-head-kpi-row"] > *').evaluateAll((els) => els.slice(0, 4).map((e) => { const r = e.getBoundingClientRect(); return [Math.round(r.top), Math.round(r.height)]; }));
      ok(`${role}: four KPI cards on one row, equal heights`, kpis.length === 4 && new Set(kpis.map((k) => k[0])).size === 1 && new Set(kpis.map((k) => k[1])).size === 1);
      // The next block after the card (KPI cards, or a load-failure banner where a mock is missing) sits 16-24px below it.
      const gap = await area.evaluate((e) => e.nextElementSibling.getBoundingClientRect().top - e.getBoundingClientRect().bottom);
      ok(`${role}: 16-24px between the filter card and the next section (${Math.round(gap)})`, gap >= 15 && gap <= 25);
      ok(`${role}: no horizontal scroll`, await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
      if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `filters-${role}-desktop.png`), clip: { x: 0, y: 0, width: 1366, height: 620 } });
      await ctx.close();
    }
    // The toolbar does not move when the refresh words change.
    {
      const { ctx, page } = await open(browser, 'super_admin', 1366);
      const before = await box(page, 'dashboard-charter-link');
      await page.evaluate(() => { const s = [...document.querySelectorAll('[data-testid="dashboard-status"] span')].find((e) => e.textContent === 'Refreshes every minute' && !e.getAttribute('aria-hidden')); if (s) s.textContent = 'Refreshing…'; });
      const after = await box(page, 'dashboard-charter-link');
      ok('toolbar: switching to "Refreshing…" moves nothing', before.x === after.x && before.y === after.y);
      const exp = await box(page, 'dashboard-export-menu');
      ok('toolbar: Export sits at the right on desktop', exp.x + exp.width > 1366 - 120);
      await ctx.close();
    }
    for (const [w, cols, name] of [[820, 2, 'tablet'], [390, 1, 'mobile']]) {
      const { ctx, page } = await open(browser, 'super_admin', w);
      const tops = await page.locator('[data-testid="kpi-grid"] > *').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top)));
      const perRow = tops.filter((t) => t === tops[0]).length;
      ok(`${name}: ${cols} KPI column(s) (got ${perRow})`, perRow === cols);
      ok(`${name}: no horizontal scroll`, await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
      const fields = await page.getByTestId('dashboard-filter-area').locator('label.label').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().width));
      ok(`${name}: filters fit the card (${fields.map(Math.round).join(', ')})`, fields.every((wd) => wd > 0 && wd <= w));
      if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `filters-${name}.png`), fullPage: false });
      await ctx.close();
    }
  } finally {
    await browser.close();
  }
})().catch((e) => { console.error(e); process.exitCode = 1; });

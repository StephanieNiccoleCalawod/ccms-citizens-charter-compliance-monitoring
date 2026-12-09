// Browser regression test for Phase 4: DEF-04 (no Result column), DEF-07 (fonts) and DEF-17 (rating code block).
// Every /api call is MOCKED and the session is a fake token; no backend is involved.
// Run:  BASE_URL=http://localhost:3100 node tests/e2e/def-phase4.cjs   (SHOTS_DIR=<folder> also saves screenshots)
const { chromium } = require('playwright');
const path = require('node:path');
const SHOTS = process.env.SHOTS_DIR || '';
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true }); };
const BASE = (process.env.BASE_URL || 'http://localhost:3000').replace(/\/$/, '');
const OFFICE = '11111111-1111-4111-8111-111111111111';
const OFFICE_B = '99999999-9999-4999-8999-999999999999';
const SVC_A = 'a0000000-0000-4000-8000-000000000001';
const SVC_B = 'a0000000-0000-4000-8000-000000000002';
const CTR = 'c0000000-0000-4000-8000-000000000001';

const ok = (label, cond) => { console.log((cond ? 'PASS ' : 'FAIL ') + label); if (!cond) process.exitCode = 1; };
const json = (r, status, body) => r.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
const apiError = (r, status, code, message = 'x', details = null) => json(r, status, { error: { code, message, details, correlation_id: 'c', timestamp: 't' } });
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const fakeJwt = (role) => `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ sub: 'u1', employee_no: 'E1', full_name: 'E2E Tester', role, office_id: role === 'super_admin' || role === 'executive' ? null : OFFICE })}.e2e`;
const id = (n) => `44444444-4444-4444-8444-${String(n).padStart(12, '0')}`;

// 25 transactions, already in the order the service returns them: newest start first.
const ROWS = Array.from({ length: 25 }, (_, i) => {
  const n = 25 - i;
  const done = n % 3 === 0;
  return {
    transaction_id: id(n), tracking_no: `CAMP-ADMIN-202610${String(n).padStart(2, '0')}-0001`, service_id: n % 2 ? SVC_A : SVC_B, service_name: n % 2 ? 'Issuance of Clearance' : 'Dental Consultation',
    service_code: n % 2 ? 'CLR-001' : 'DEN-001', office_code: 'CAMP-ADMIN', counter_id: n % 5 === 0 ? CTR : null, counter_label: n % 5 === 0 ? 'Window 1' : null, client_type: 'STUDENT',
    status: done ? 'COMPLETED' : n % 7 === 0 ? 'CANCELLED' : 'IN_PROGRESS', started_at: `2026-10-${String(n).padStart(2, '0')}T01:00:00.000Z`, ended_at: done ? `2026-10-${String(n).padStart(2, '0')}T02:00:00.000Z` : null,
    started_by: 'someone', is_backdated: n === 25, elapsed_working_minutes: done ? 45 : null, is_compliant: done ? n % 2 === 0 : null, variance_minutes: done ? (n % 2 === 0 ? -15 : 20) : null, held_minutes: 0,
  };
});
const detailOf = (row, extra = {}) => ({ ...row, standard_duration_days: 0, standard_duration_hours: 1, standard_duration_minutes: 0, hold_started_at: null, hold_reason: null, cancel_reason: null, backdate_reason: null, version: 1, ...extra });

async function mocked(browser, role, { w = 1300, h = 1400, list, detail, rows = ROWS } = {}) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h } });
  const page = await ctx.newPage();
  const log = { lists: [], details: [], all: [], unmocked: [] };
  await page.route('**/api/**', async (r) => {
    const req = r.request();
    const u = new URL(req.url());
    const path = u.pathname;
    log.all.push(`${req.method()} ${path}${u.search}`);
    if (path === '/api/identity/auth/refresh') return json(r, 200, { access_token: fakeJwt(role), expires_in: 900 });
    if (path === '/api/operations/transactions' && req.method() === 'GET') {
      log.lists.push(u.searchParams);
      if (list) return list(r, u.searchParams, rows);
      const q = u.searchParams;
      let items = rows.filter((t) => (!q.get('status') || t.status === q.get('status')) && (!q.get('service_id') || t.service_id === q.get('service_id')) && (!q.get('q') || t.tracking_no.startsWith(q.get('q'))));
      const size = Number(q.get('page_size') || 20);
      const page = Number(q.get('page') || 1);
      return json(r, 200, { items: items.slice((page - 1) * size, page * size), page, page_size: size, total: items.length });
    }
    const m = /^\/api\/operations\/transactions\/([^/]+)$/.exec(path);
    if (m && req.method() === 'GET') { log.details.push(m[1]); return detail ? detail(r, m[1]) : json(r, 200, detailOf(rows.find((t) => t.transaction_id === m[1]) ?? rows[0])); }
    if (path === '/api/catalogue/services') return json(r, 200, { items: [{ service_id: SVC_A, service_code: 'CLR-001', service_name: 'Issuance of Clearance', office_id: OFFICE, office_code: 'CAMP-ADMIN', is_active: true }, { service_id: SVC_B, service_code: 'DEN-001', service_name: 'Dental Consultation', office_id: OFFICE, office_code: 'CAMP-ADMIN', is_active: true }], total: 2, page: 1, page_size: 100 });
    if (path === '/api/catalogue/offices') return json(r, 200, { items: [{ office_id: OFFICE, office_code: 'CAMP-ADMIN', office_name: 'Admin' }, { office_id: OFFICE_B, office_code: 'CAMP-SAS', office_name: 'SAS' }], total: 2 });
    if (path === '/api/operations/counters') return json(r, 200, { items: [{ counter_id: CTR, office_id: OFFICE, label: 'Window 1', is_active: true }] });
    const rc = /^\/api\/operations\/transactions\/([^/]+)\/rating-code$/.exec(path);
    if (rc) return json(r, 200, { code: 'ABCDEFGHJKMN', used: rc[1] === id(6) });
    if (path.startsWith('/api/operations/transactions/') && /\/(receipts?|events|history|holds)/.test(path)) return json(r, 200, { items: [] });
    if (path === '/api/operations/settings') return json(r, 200, { hold_enabled: true, counters_enabled: true, version: 1 });
    log.unmocked.push(`${req.method()} ${path}`);
    return json(r, 404, { error: { code: 'NOT_MOCKED', message: path } });
  });
  await ctx.addCookies([{ name: 'ccms_signed_in', value: '1', url: BASE }]);
  return { page, ctx, log };
}

const openList = async (page) => { await page.goto(`${BASE}/transactions`, { waitUntil: "load", timeout: 90000 }); await page.getByTestId("tx-row").first().waitFor({ timeout: 60000 }); };
const fontOf = (loc) => loc.evaluate((el) => getComputedStyle(el).fontFamily);

(async () => {
  const browser = await chromium.launch();
  try {
    // DEF-04: 8 columns, no Result; the outcome line stays.
    {
      const { page, ctx } = await mocked(browser, "office_head");
      await openList(page);
      const heads = (await page.locator("thead th").allInnerTexts()).map((t) => t.trim().toLowerCase());
      ok("DEF-04: 8 columns, no Result", heads.length === 8 && !heads.includes("result"));
      ok("DEF-04: the outcome line under the status stays", (await page.getByTestId("tx-outcome").count()) > 0);
      ok("DEF-07: tracking numbers in the list use the body font", !/mono/i.test(await fontOf(page.locator(".td-id").first())));
      await shot(page, "def04-transactions-list");

      // DEF-17: a completed transaction shows the rating code block.
      await page.getByRole("button", { name: "View details of CAMP-ADMIN-20261012-0001" }).click();
      const panel = page.getByTestId("rating-code-panel");
      await panel.waitFor({ timeout: 30000 });
      ok("DEF-17: heading", (await panel.innerText()).includes("Give this code to the client"));
      ok("DEF-17: the code is grouped XXXX-XXXX-XXXX", (await page.getByTestId("rating-code").innerText()).trim() === "ABCD-EFGH-JKMN");
      const size = await page.getByTestId("rating-code").evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
      ok("DEF-17: the code is 28-32px", size >= 28 && size <= 32);
      ok("DEF-07: the rating code uses the loaded monospace font", /JetBrains/i.test(await fontOf(page.getByTestId("rating-code"))));
      ok("DEF-07: the tracking number on the detail uses the loaded monospace font", /JetBrains/i.test(await fontOf(page.getByTestId("tracking-no"))));
      ok("DEF-17: Print rating slip is the primary button", /btn-primary/.test(await page.getByTestId("rating-print").getAttribute("class")));
      ok("DEF-17: It works once.", (await panel.innerText()).includes("It works once."));
      await ctx.grantPermissions(["clipboard-read", "clipboard-write"], { origin: BASE });
      await page.getByTestId("rating-copy").click();
      await page.getByTestId("rating-copied").filter({ hasText: "Copied" }).waitFor({ timeout: 5000 }).catch(() => {});
      ok("DEF-17: Copy code copies the grouped code", (await page.evaluate(() => navigator.clipboard.readText())) === "ABCD-EFGH-JKMN");
      await panel.scrollIntoViewIfNeeded();
      await shot(page, "def17-rating-code");
      await ctx.close();
    }
    // DEF-17: a used code is dimmed with a Used badge and no primary button.
    {
      const { page, ctx } = await mocked(browser, "office_head");
      await openList(page);
      await page.getByRole("button", { name: "View details of CAMP-ADMIN-20261006-0001" }).click();
      const panel = page.getByTestId("rating-code-panel");
      await panel.waitFor({ timeout: 30000 });
      ok("DEF-17 used: Used badge, no print or copy", (await panel.getAttribute("data-used")) === "true" && (await page.getByTestId("rating-code-used").count()) === 1 && (await page.getByTestId("rating-print").count()) === 0 && (await page.getByTestId("rating-copy").count()) === 0);
      await panel.scrollIntoViewIfNeeded();
      await shot(page, "def17-rating-code-used");
      await ctx.close();
    }
  } finally {
    await browser.close();
  }
})().catch((e) => { console.error(e); process.exitCode = 1; });

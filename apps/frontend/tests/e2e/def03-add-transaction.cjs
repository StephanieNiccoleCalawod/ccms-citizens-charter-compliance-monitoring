// Browser regression test for DEF-03: Add transaction wording and the print-slip action on the success dialog.
// It needs only the frontend at BASE_URL: every /api call is MOCKED and the session is a fake token, so no backend, transaction or
// email is involved. The mock plays back the Operations service's answers; it does NOT prove the service's own validation.
//
// Run:  node tests/e2e/def03-add-transaction.cjs       (SHOTS_DIR=<folder> also saves screenshots)
const { chromium } = require('playwright');
const path = require('node:path');

const BASE = (process.env.BASE_URL || 'http://localhost:3000').replace(/\/$/, '');
const SHOTS = process.env.SHOTS_DIR || '';
const OFFICE = '11111111-1111-4111-8111-111111111111';
const SVC = 'a0000000-0000-4000-8000-000000000001';
const TID = '44444444-4444-4444-8444-000000000001';

const ok = (label, cond) => { console.log((cond ? 'PASS ' : 'FAIL ') + label); if (!cond) process.exitCode = 1; };
const json = (r, status, body) => r.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const fakeJwt = (role) => `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ sub: 'u1', employee_no: 'E1', full_name: 'E2E Tester', role, office_id: OFFICE })}.e2e`;
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true }); };
const SERVICE = { service_id: SVC, service_code: 'CLR-001', service_name: 'Issuance of Clearance', office_id: OFFICE, office_code: 'CAMP-ADMIN', office_name: 'Admin', is_active: true, allowed_client_types: ['STUDENT', 'ALUMNI', 'EMPLOYEE', 'EXTERNAL'] };
const STANDARD = { standard_id: 's1', duration_days: 0, duration_hours: 1, duration_minutes: 0, service_code: 'CLR-001', service_name: 'Issuance of Clearance', office_id: OFFICE, office_code: 'CAMP-ADMIN', office_name: 'Admin', classification: 'SIMPLE', allowed_client_types: ['STUDENT', 'ALUMNI', 'EMPLOYEE', 'EXTERNAL'] };
const created = (body) => ({ transaction_id: TID, tracking_no: 'CAMP-ADMIN-20261210-0001', status: 'IN_PROGRESS', service_name: 'Issuance of Clearance', office_name: 'Admin', client_type: body.client_type, started_at: '2026-12-10T01:00:00.000Z', standard_duration_days: 0, standard_duration_hours: 1, standard_duration_minutes: 0, client_has_email: !body.client_has_no_email, client_email: body.client_email ?? null });

const IN_HOURS = { is_working_day: true, window: { opening_time: '00:00', closing_time: '23:59' }, working_intervals: [{ opening_time: '00:00', closing_time: '23:59' }] };
const HOLIDAY = { is_working_day: false, window: null, working_intervals: [], reason: { code: 'HOLIDAY', description: 'Rizal Day' } };

async function open(browser, { answer, hours = () => [200, IN_HOURS], path: start = '/transactions/new' } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 1500 } });
  const page = await ctx.newPage();
  const log = { posts: [], unmocked: [], hourChecks: [] };
  await page.route('**/api/**', async (r) => {
    const req = r.request();
    const p = new URL(req.url()).pathname;
    if (p === '/api/identity/auth/refresh') return json(r, 200, { access_token: fakeJwt('office_staff'), expires_in: 900 });
    if (p === '/api/catalogue/services') return json(r, 200, { items: [SERVICE], total: 1, page: 1, page_size: 100 });
    if (p === `/api/catalogue/services/${SVC}/standard`) return json(r, 200, STANDARD);
    if (p === `/api/catalogue/services/${SVC}`) return json(r, 200, { service: SERVICE, standards: [STANDARD], documents: [] });
    if (p === '/api/operations/transactions' && req.method() === 'GET') return json(r, 200, { items: [], page: 1, page_size: 20, total: 0 });
    if (p === '/api/calendar/is-working-day') { log.hourChecks.push(new URL(req.url()).searchParams.get('officeId')); const [st, body] = hours(); return json(r, st, body); }
    if (p === '/api/operations/settings') return json(r, 200, { hold_enabled: true, counters_enabled: false, version: 1 });
    if (p === '/api/operations/transactions' && req.method() === 'POST') {
      const body = JSON.parse(req.postData() || '{}');
      log.posts.push(body);
      return answer ? answer(r, body, log.posts.length) : json(r, 201, created(body));
    }
    log.unmocked.push(`${req.method()} ${p}`);
    return json(r, 404, { error: { code: 'NOT_MOCKED', message: p } });
  });
  await ctx.addCookies([{ name: 'ccms_signed_in', value: '1', url: BASE }]);
  await page.goto(`${BASE}${start}`, { waitUntil: 'load', timeout: 90000 });
  if (start === '/transactions/new') await page.locator('#start-service').waitFor({ timeout: 60000 });
  return { ctx, page, log };
}

// The failure dialog (S8-51) opens over the form; closing it moves focus to the first field with a problem.
async function closeResult(page) {
  const close = page.locator('[data-testid="result-close"], [data-testid="result-ok"]');
  await close.first().waitFor({ timeout: 10000 });
  await close.first().click();
  await page.getByRole('alertdialog').waitFor({ state: 'detached', timeout: 10000 }).catch(() => {});
}

async function fillBasics(page) {
  await page.locator('#start-service').click();
  await page.getByRole('option', { name: /Issuance of Clearance/ }).first().click();
  await page.getByText('This service lists no mandatory documents', { exact: false }).click();
  await page.locator('#start-client-type').selectOption('EXTERNAL');
}

// DEF-08: Add transaction asks first; a form with a problem never reaches the confirm.
async function submitAdd(page) {
  await page.getByRole('button', { name: 'Add transaction', exact: true }).click();
  const confirm = page.getByTestId('result-confirm');
  if (await confirm.waitFor({ timeout: 1500 }).then(() => true, () => false)) await confirm.click();
}

(async () => {
  const browser = await chromium.launch();
  try {
    const { ctx, page, log } = await open(browser);
    ok("page heading says Add transaction", (await page.getByRole("heading", { level: 1 }).first().innerText()).trim() === "Add transaction");
    ok("no Start transaction wording on the page", !/Start transaction/i.test(await page.locator("main").innerText()));
    await fillBasics(page);
    await page.locator("#start-email-none").check();
    await page.getByRole("button", { name: "Add transaction", exact: true }).click();
    const ask = page.getByTestId("result-confirm");
    await ask.waitFor({ timeout: 10000 });
    ok("DEF-08: Add transaction asks first and sends nothing yet", log.posts.length === 0 && (await page.getByTestId("result-title").innerText()).trim() === "Add transaction?");
    await shot(page, "def08-confirm-add-transaction");
    await ask.dblclick();
    const dialog = page.getByRole("dialog").or(page.getByRole("alertdialog"));
    await page.getByTestId("result-action").waitFor({ timeout: 30000 });
    const text = await dialog.first().innerText();
    ok("success says Transaction added", /Transaction added/.test(text));
    ok("success shows the tracking number", text.includes("CAMP-ADMIN-20261210-0001"));
    ok("success offers Print acknowledgement slip", (await page.getByTestId("result-action").innerText()).trim() === "Print acknowledgement slip");
    await shot(page, "def03-added-modal");
    await page.getByTestId("result-action").click();
    await page.waitForURL(new RegExp("/transactions/" + TID + "/acknowledgement"), { timeout: 30000 }).catch(() => {});
    ok("the action opens the acknowledgement slip", page.url().endsWith("/transactions/" + TID + "/acknowledgement"));
    ok("DEF-08: a double click on confirm sends one POST", log.posts.length === 1);
    await ctx.close();
    // DEF-08: the confirm opens over the Add transaction modal; Esc closes only the confirm and focus stays in the form.
    {
      const { ctx, page, log } = await open(browser, { path: '/transactions' });
      await page.getByTestId('add-transaction').first().click();
      await page.locator('#start-service').waitFor({ timeout: 60000 });
      await fillBasics(page);
      await page.locator('#start-email-none').check();
      await page.getByRole('dialog', { name: 'Add transaction' }).getByRole('button', { name: 'Add transaction', exact: true }).click();
      await page.getByTestId('result-confirm').waitFor({ timeout: 10000 });
      ok('DEF-08 modal over modal: the confirm has focus', await page.evaluate(() => Boolean(document.activeElement?.closest('[data-testid="result-modal"]'))));
      await shot(page, 'def08-confirm-over-modal');
      await page.keyboard.press('Escape');
      await page.getByTestId('result-modal').waitFor({ state: 'detached', timeout: 5000 });
      ok('DEF-08 modal over modal: Esc closes only the confirm; the form stays open with what was typed', (await page.locator('#start-service').count()) === 1 && (await page.locator('#start-email-none').isChecked()) && log.posts.length === 0);
      await page.waitForTimeout(200);
      ok('DEF-08 modal over modal: focus is back inside the Add transaction modal', await page.evaluate(() => Boolean(document.activeElement?.closest('[role="dialog"]'))));
      await ctx.close();
    }
    // DEF-08 (PM 12/10): outside working hours is ONE dialog, "Add transaction outside working hours?" with "Add anyway".
    {
      const { ctx, page, log } = await open(browser, { hours: () => [200, HOLIDAY] });
      await fillBasics(page);
      await page.locator('#start-email-none').check();
      await page.getByRole('button', { name: 'Add transaction', exact: true }).click();
      await page.getByTestId('result-confirm').waitFor({ timeout: 10000 });
      const title = (await page.getByTestId('result-title').innerText()).trim();
      const body = await page.getByTestId('result-modal').innerText();
      ok('DEF-08 outside hours: Core is asked about the service office', log.hourChecks.length === 1 && log.hourChecks[0] === OFFICE);
      ok('DEF-08 outside hours: one dialog titled "Add transaction outside working hours?"', title === 'Add transaction outside working hours?' && log.posts.length === 0);
      ok('DEF-08 outside hours: it says why (holiday) and offers Add anyway', body.includes('Today is a holiday (Rizal Day).') && (await page.getByTestId('result-confirm').innerText()).trim() === 'Add anyway');
      await shot(page, 'def08-outside-hours-one-dialog');
      await page.getByTestId('result-confirm').dblclick();
      await page.getByTestId('result-action').waitFor({ timeout: 30000 });
      ok('DEF-08 outside hours: one POST, sent with confirmOutsideHours, and no second warning', log.posts.length === 1 && log.posts[0].confirmOutsideHours === true && /Transaction added/.test(await page.getByTestId('result-modal').innerText()));
      await ctx.close();
    }
    // Core cannot answer: the plain confirm, then the server's 409 still brings up the warning (the old two-step, as a fallback only).
    {
      const answer = (r, body) => (body.confirmOutsideHours === true ? json(r, 201, created(body)) : json(r, 409, { error: { code: 'OUTSIDE_WORKING_TIME', message: 'Outside', details: { reason: { code: 'NON_WORKING_DAY' } } } }));
      const { ctx, page, log } = await open(browser, { answer, hours: () => [503, { error: { code: 'CALENDAR_UNAVAILABLE', message: 'down' } }] });
      await fillBasics(page);
      await page.locator('#start-email-none').check();
      await page.getByRole('button', { name: 'Add transaction', exact: true }).click();
      await page.getByTestId('result-confirm').waitFor({ timeout: 10000 });
      ok('DEF-08 Core down: falls back to "Add transaction?"', (await page.getByTestId('result-title').innerText()).trim() === 'Add transaction?');
      await page.getByTestId('result-confirm').click();
      const warn = page.getByRole('alertdialog', { name: 'Add transaction outside working hours?' });
      await warn.waitFor({ timeout: 10000 });
      await warn.getByRole('button', { name: 'Add anyway' }).click();
      await page.getByTestId('result-action').waitFor({ timeout: 30000 });
      ok('DEF-08 Core down: the 409 warning has the same title and the retry is one more POST with confirmOutsideHours', log.posts.length === 2 && log.posts[1].confirmOutsideHours === true);
      await ctx.close();
    }
  } finally {
    await browser.close();
  }
})().catch((e) => { console.error(e); process.exitCode = 1; });

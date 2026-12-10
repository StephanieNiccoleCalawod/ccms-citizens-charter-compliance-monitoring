// Browser regression test for DEF-12 (the client email choice on Add transaction). A plain Playwright script (no test runner).
// It needs only the frontend at BASE_URL: every /api call is MOCKED and the session is a fake token, so no backend, transaction or
// email is involved. The mock plays back the Operations service's answers; it does NOT prove the service's own validation.
//
// Run:  node tests/e2e/def12-email-choice.cjs        (SHOTS_DIR=<folder> also saves screenshots)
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

async function open(browser, { answer } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 1500 } });
  const page = await ctx.newPage();
  const log = { posts: [], unmocked: [] };
  await page.route('**/api/**', async (r) => {
    const req = r.request();
    const p = new URL(req.url()).pathname;
    if (p === '/api/identity/auth/refresh') return json(r, 200, { access_token: fakeJwt('office_staff'), expires_in: 900 });
    if (p === '/api/catalogue/services') return json(r, 200, { items: [SERVICE], total: 1, page: 1, page_size: 100 });
    if (p === `/api/catalogue/services/${SVC}/standard`) return json(r, 200, STANDARD);
    if (p === `/api/catalogue/services/${SVC}`) return json(r, 200, { service: SERVICE, standards: [STANDARD], documents: [] });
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
  await page.goto(`${BASE}/transactions/new`, { waitUntil: 'load', timeout: 90000 });
  await page.locator('#start-service').waitFor({ timeout: 60000 });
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
    {
      const { ctx, page, log } = await open(browser);
      await fillBasics(page);
      ok('the form starts with neither choice selected', !(await page.locator('#start-email-has').isChecked()) && !(await page.locator('#start-email-none').isChecked()));
      ok('no address box before a choice', (await page.locator('#start-email').count()) === 0);
      await shot(page, 'def12-empty-choice');
      await submitAdd(page);
      await page.getByText('Choose whether the client has an email address').first().waitFor();
      ok('submitting without a choice sends nothing and shows the error', log.posts.length === 0);
      await closeResult(page);
      await page.waitForFunction(() => document.activeElement?.id === 'start-email-has', null, { timeout: 5000 }).catch(() => {});
      ok('closing the dialog focuses the first radio', await page.evaluate(() => document.activeElement?.id === 'start-email-has'));
      await shot(page, 'def12-choice-error');

      await page.locator('#start-email-has').check();
      ok('has email: a required address box appears', (await page.locator('#start-email').count()) === 1 && /Client email address\s*\*/i.test(await page.locator('label[for="start-email"]').innerText()));
      await page.locator('#start-email').fill('bad@');
      await submitAdd(page);
      await page.getByText('Enter a valid email address').first().waitFor();
      ok('has email: a malformed address is refused before sending', log.posts.length === 0);
      await closeResult(page);
      await page.locator('#start-email').fill('  client@example.com ');
      await shot(page, 'def12-has-email');
      await submitAdd(page);
      await page.getByTestId('tracking-no').waitFor({ timeout: 30000 });
      const body = log.posts.at(-1);
      ok('has email: the body has client_has_no_email false (a real boolean) and the trimmed address', body.client_has_no_email === false && body.client_email === 'client@example.com');
      ok('the acknowledgement link stays', (await page.getByTestId('acknowledgement-link').getAttribute('href')) === `/transactions/${TID}/acknowledgement`);
      ok('no unmocked call needed for the flow', !log.unmocked.some((u) => /transactions|catalogue\/services/.test(u)));
      await ctx.close();
    }
    {
      const { ctx, page, log } = await open(browser);
      await fillBasics(page);
      await page.locator('#start-email-has').check();
      await page.locator('#start-email').fill('previous@client.co');
      await page.locator('#start-email-none').check();
      ok('no email: the address box goes away and the slip note shows', (await page.locator('#start-email').count()) === 0 && (await page.getByTestId('no-email-note').innerText()) === 'Give the client a printed acknowledgement slip.');
      await page.locator('#start-email-has').check();
      ok('a typed address is cleared by choosing no email', (await page.locator('#start-email').inputValue()) === '');
      await page.locator('#start-email-none').check();
      await shot(page, 'def12-no-email');
      await submitAdd(page);
      await page.getByTestId('tracking-no').waitFor({ timeout: 30000 });
      const body = log.posts.at(-1);
      ok('no email: the body has client_has_no_email true and no address', body.client_has_no_email === true && !Object.hasOwn(body, 'client_email'));
      ok('no email: the success view offers the printed acknowledgement', (await page.getByTestId('acknowledgement-link').count()) === 1);
      await ctx.close();
    }
    {
      // A server field error on the choice lands on the radio group and keeps what was typed.
      const { ctx, page } = await open(browser, { answer: (r) => json(r, 400, { error: { code: 'VALIDATION_ERROR', message: 'Please correct the highlighted fields', details: { client_has_no_email: 'Remove the email address, or choose “Client has an email address”' } } }) });
      await fillBasics(page);
      await page.locator('#start-email-none').check();
      await submitAdd(page);
      await closeResult(page);
      await page.locator('#start-email-choice-error').waitFor();
      ok('a server choice error shows beside the group', /Remove the email address/.test(await page.locator('#start-email-choice-error').innerText()));
      ok('the choice is kept after the failure', await page.locator('#start-email-none').isChecked());
      await ctx.close();
    }
  } finally {
    await browser.close();
  }
})().catch((err) => { console.error(err); process.exitCode = 1; });

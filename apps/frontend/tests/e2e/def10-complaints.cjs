// Browser regression test for the public complaint pages after DEF-09 / DEF-10 A, C, D. A plain Playwright script (no test runner).
// It needs only the frontend at BASE_URL (npm run dev or npm start): every /api call is MOCKED with page routes, shaped like the
// Oversight service's answers, so no backend, complaint or email is involved. It does NOT prove the service's own rules (rate limits,
// enumeration, response allow-list); those are the service's tests. Any /api call that is not mocked fails the run.
//
// Run:  node tests/e2e/def10-complaints.cjs          (SHOTS_DIR=<folder> also saves screenshots)
const { chromium } = require('playwright');
const path = require('node:path');

const BASE = (process.env.BASE_URL || 'http://localhost:3000').replace(/\/$/, '');
const SHOTS = process.env.SHOTS_DIR || '';
const NEW_REF = 'CMP-20261207-ABCD-EFGH-JKMN-PQRS';
const OLD_REF = 'CMP-20261113-ABCDEF';
const OFFICE = '11111111-1111-4111-8111-111111111111';

const ok = (label, cond) => { console.log((cond ? 'PASS ' : 'FAIL ') + label); if (!cond) process.exitCode = 1; };
const json = (r, status, body, headers = {}) => r.fulfill({ status, contentType: 'application/json', headers, body: JSON.stringify(body) });
const apiError = (r, status, code, message = 'x', details = null, headers = {}) => json(r, status, { error: { code, message, details } }, headers);
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true }); };

async function open(browser, { emailSent = true, statusAnswer } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1100, height: 900 } });
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: BASE });
  const page = await ctx.newPage();
  const log = { all: [], urls: [], posts: [], unmocked: [] };
  page.on('request', (req) => log.urls.push(req.url()));
  await page.route('**/api/**', async (r) => {
    const req = r.request();
    const u = new URL(req.url());
    log.all.push(`${req.method()} ${u.pathname}${u.search}`);
    if (u.pathname.endsWith('/complaints/tracking-check')) return json(r, 200, { found: true, office_id: OFFICE, office_name: 'Registrar', service_name: 'Request for TOR', date: '2026-12-01' });
    if (u.pathname.endsWith('/complaints') && req.method() === 'POST') { log.posts.push(JSON.parse(req.postData() || '{}')); return json(r, 201, { reference: NEW_REF, status: 'RECEIVED', email_sent: emailSent }); }
    if (u.pathname.endsWith('/complaints/status') && req.method() === 'POST') { const body = JSON.parse(req.postData() || '{}'); log.posts.push(body); return statusAnswer(r, body); }
    if (u.pathname.endsWith('/complaints/recover') && req.method() === 'POST') { log.posts.push(JSON.parse(req.postData() || '{}')); return json(r, 202, { message: 'If any complaints were filed with this email, we have sent the reference numbers.' }); }
    if (u.pathname.includes('/catalogue/public/offices')) return json(r, 200, { items: [{ office_id: OFFICE, office_code: 'REG', office_name: 'Registrar' }] });
    log.unmocked.push(`${req.method()} ${u.pathname}`);
    return r.fulfill({ status: 599, body: 'unmocked' });
  });
  return { ctx, page, log };
}

const resolved = (r, body) => {
  if (body.reference === NEW_REF) return json(r, 200, { reference: NEW_REF, status: 'RESOLVED', filed_at: '2026-12-07T01:00:00.000Z', due_at: '2026-12-14T09:00:00.000Z', reply: 'We spoke with the office.\nYour TOR is ready for pick-up.' });
  if (body.reference === OLD_REF) return json(r, 200, { reference: OLD_REF, status: 'ACKNOWLEDGED' });
  if (body.reference === 'CMP-20261207-ZZZZ-ZZZZ-ZZZZ-ZZZZ') return apiError(r, 429, 'RATE_LIMITED', 'Too many requests.', null, { 'retry-after': '900' });
  return apiError(r, 404, 'COMPLAINT_NOT_FOUND', 'Complaint not found');
};

async function fileOne(page) {
  await page.goto(`${BASE}/complaint`, { waitUntil: 'load', timeout: 90000 });
  await page.locator('#c-tracking').fill('CAMP-REG-20261201-0001');
  await page.getByRole('button', { name: 'Check', exact: true }).click();
  await page.getByTestId('complaint-form').waitFor();
}

(async () => {
  const browser = await chromium.launch();
  try {
    // DEF-10 A: the caution and the guidance are on the form before submitting.
    {
      const { ctx, page, log } = await open(browser, { emailSent: null, statusAnswer: resolved });
      await fileOne(page);
      ok('A: the no-email caution shows before submitting', /If you leave your email blank, we cannot send you updates/.test(await page.getByTestId('complaint-no-email-caution').innerText()));
      ok('A: the description asks not to include other people', (await page.getByTestId('complaint-others-guidance').innerText()).trim() === 'Do not include personal details of other people.');
      await shot(page, 'def10a-form');
      await page.locator('#c-category').selectOption('DELAYED_SERVICE');
      await page.getByRole('button', { name: 'Submit complaint' }).click();
      await page.getByTestId('complaint-reference-box').waitFor();
      ok('DEF-09 no email: the strong warning shows', /No email was given, so we cannot send you updates/.test(await page.getByTestId('complaint-reference-message').innerText()));
      ok('DEF-09: the reference shows in full', (await page.getByTestId('complaint-reference').innerText()).trim() === NEW_REF);
      ok('DEF-09: the box is a status region (announced)', (await page.getByTestId('complaint-reference-box').getAttribute('role')) === 'status');
      await page.getByTestId('complaint-reference-copy').click();
      await page.getByText('Copied', { exact: true }).waitFor({ timeout: 3000 }).catch(() => {});
      ok('DEF-09: Copy says Copied and the clipboard holds the reference', (await page.getByTestId('complaint-reference-copied').innerText()) === 'Copied' && (await page.evaluate(() => navigator.clipboard.readText())) === NEW_REF);
      ok('DEF-09: Print / Save is offered', (await page.getByTestId('complaint-reference-print').count()) === 1);
      const link = await page.getByRole('link', { name: 'Check the status of this complaint' }).getAttribute('href');
      ok('C: the status link carries the reference in the fragment, not the query', link === `/complaint/status#ref=${NEW_REF}`);
      await shot(page, 'def09-no-email');
      ok('no unmocked API call', log.unmocked.length === 0);
      await ctx.close();
    }
    for (const [emailSent, expected, name] of [[true, /We also sent this to ana@example\.com\./, 'def09-sent'], [false, /We could not send the email\. Write this number down\./, 'def09-failed']]) {
      const { ctx, page } = await open(browser, { emailSent, statusAnswer: resolved });
      await fileOne(page);
      await page.locator('#c-category').selectOption('DELAYED_SERVICE');
      await page.locator('#c-email').fill('ana@example.com');
      await page.getByRole('button', { name: 'Submit complaint' }).click();
      await page.getByTestId('complaint-reference-box').waitFor();
      ok(`DEF-09 email_sent=${emailSent}: the right message`, expected.test(await page.getByTestId('complaint-reference-message').innerText()));
      await shot(page, name);
      await ctx.close();
    }

    // DEF-10 C: an email link (#ref=) is read, removed from the address bar, and looked up by POST.
    {
      const { ctx, page, log } = await open(browser, { statusAnswer: resolved });
      await page.goto(`${BASE}/complaint/status#ref=${NEW_REF.toLowerCase()}`, { waitUntil: 'load', timeout: 90000 });
      await page.getByTestId('complaint-status-result').waitFor();
      ok('C: the hash is removed from the address bar', !page.url().includes('#') && !page.url().includes('ref='));
      ok('C: the lookup is a POST with the normalised reference in the body', log.posts.some((b) => b.reference === NEW_REF));
      ok('C: no request URL carries the reference', !log.urls.some((u) => u.toUpperCase().includes(NEW_REF)));
      ok('C: the input shows the normalised reference', (await page.locator('#s-ref').inputValue()) === NEW_REF);
      ok('C: resolved shows status, filed and due dates', /Resolved/.test(await page.getByTestId('complaint-status-result').innerText()) && (await page.getByTestId('complaint-status-filed').innerText()) === '12/07/2026 9:00 AM' && (await page.getByTestId('complaint-status-due').innerText()) === '12/14/2026 5:00 PM');
      ok('C: the reply shows, line breaks kept', /Your TOR is ready for pick-up\./.test(await page.getByTestId('complaint-status-reply').innerText()));
      await shot(page, 'def10c-resolved');

      await page.locator('#s-ref').fill(OLD_REF.toLowerCase());
      await page.getByRole('button', { name: 'Check status' }).click();
      await page.getByText('Acknowledged', { exact: true }).waitFor();
      ok('C: an old reference shows the status only (no dates, no reply)', (await page.getByTestId('complaint-status-filed').count()) === 0 && (await page.getByTestId('complaint-status-reply').count()) === 0);
      await shot(page, 'def10c-legacy');

      await page.locator('#s-ref').fill('CMP-20261207-AAAA-BBBB-CCCC-DDDD');
      await page.getByRole('button', { name: 'Check status' }).click();
      await page.getByTestId('complaint-status-missing').waitFor();
      ok('C: an unknown reference shows the same not-found message', /We could not find a complaint with that reference number/.test(await page.getByTestId('complaint-status-missing').innerText()));

      await page.locator('#s-ref').fill('CMP-20261207-ZZZZ-ZZZZ-ZZZZ-ZZZZ');
      await page.getByRole('button', { name: 'Check status' }).click();
      await page.getByText('Please wait and try again.').waitFor();
      ok('C: too many tries shows a calm wait message', true);

      // DEF-10 D: recovery.
      ok('D: the status page no longer shows the recovery form', (await page.getByTestId('complaint-recover-form').count()) === 0);
      await page.getByRole('link', { name: 'Forgot your reference number?' }).click();
      await page.getByTestId('complaint-recover-form').waitFor();
      ok('D: the link opens the recovery page', new URL(page.url()).pathname === '/complaint/recover');
      ok('D: the page says a citizen without an email cannot recover', /did not provide an email address when filing/.test(await page.getByTestId('complaint-recover-no-email').innerText()));
      ok('D: no error is shown before the person types', (await page.locator('#r-email-error').count()) === 0 && (await page.locator('#r-email').getAttribute('aria-invalid')) === 'false');
      await page.getByRole('button', { name: 'Send reference number' }).click();
      ok('D: an empty send shows the email error and sends nothing', (await page.locator('#r-email-error').count()) === 1 && !log.posts.some((b) => 'email' in b));
      await page.locator('#r-email').fill('  ana@example.com ');
      await page.getByRole('button', { name: 'Send reference number' }).click();
      await page.getByTestId('complaint-recover-sent').waitFor();
      ok('D: the same generic sentence shows, never the server text', (await page.getByTestId('complaint-recover-sent').innerText()).trim() === 'If your email address is associated with a complaint, your reference number will be sent to your inbox.');
      ok('D: only the trimmed email is sent', log.posts.some((b) => b.email === 'ana@example.com' && Object.keys(b).length === 1));
      await shot(page, 'def10d-recovery');
      ok('no unmocked API call', log.unmocked.length === 0);
      await ctx.close();
    }
  } finally {
    await browser.close();
  }
})().catch((err) => { console.error(err); process.exitCode = 1; });

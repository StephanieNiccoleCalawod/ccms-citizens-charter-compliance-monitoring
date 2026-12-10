// Browser regression test for DEF-11 / DEF-10 E on the staff Complaints page, and the DEF-14 reply counter. A plain Playwright script.
// It needs only the frontend at BASE_URL: every /api call is MOCKED per role, shaped like the Oversight service's complaintDto (full contact
// for Super Admin, masked for Office Head, absent for Executive and Office Staff; email_delivery only for the first two). It does NOT prove
// the service's masking or access rules; those are the service's tests.
//
// Run:  node tests/e2e/def11-complaint-contact.cjs     (SHOTS_DIR=<folder> also saves screenshots)
const { chromium } = require('playwright');
const path = require('node:path');

const BASE = (process.env.BASE_URL || 'http://localhost:3000').replace(/\/$/, '');
const SHOTS = process.env.SHOTS_DIR || '';
const OFFICE = '11111111-1111-4111-8111-111111111111';
const CID = '55555555-5555-4555-8555-000000000001';

const ok = (label, cond) => { console.log((cond ? 'PASS ' : 'FAIL ') + label); if (!cond) process.exitCode = 1; };
const json = (r, status, body) => r.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const fakeJwt = (role) => `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ sub: 'u1', employee_no: 'E1', full_name: 'E2E Tester', role, office_id: role === 'super_admin' || role === 'executive' ? null : OFFICE })}.e2e`;
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true }); };

const base = { complaint_id: CID, reference: 'CMP-20261207-ABCD-EFGH-JKMN-PQRS', office_id: OFFICE, category: 'DELAYED_SERVICE', category_label: 'Service not given within the processing time', description: 'Waited three days.', tracking_no: 'CAMP-REG-20261201-0001', status: 'ACKNOWLEDGED', created_at: '2026-12-07T01:00:00.000Z', due_at: '2026-12-14T09:00:00.000Z', overdue: false, acknowledged_at: '2026-12-07T02:00:00.000Z', resolved_at: null, reply: null };
const delivery = { received: 'SENT', acknowledged: 'FAILED', resolved: null, could_not_email: true, no_address: false };
const DTO = {
  super_admin: { ...base, complainant_name: 'Juan Dela Cruz', complainant_email: 'juan@gmail.com', email_delivery: delivery },
  office_head: { ...base, complainant_name: 'J*** D***', complainant_email: 'j***@g***.com', email_delivery: delivery },
  executive: { ...base },
  office_staff: { ...base },
};

async function open(browser, role) {
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 1200 } });
  const page = await ctx.newPage();
  const log = { unmocked: [] };
  await page.route('**/api/**', async (r) => {
    const req = r.request();
    const p = new URL(req.url()).pathname;
    if (p === '/api/identity/auth/refresh') return json(r, 200, { access_token: fakeJwt(role), expires_in: 900 });
    if (p === '/api/identity/me') return json(r, 200, { access: { complaints: true }, what_i_can_do: [] });
    if (p === `/api/logs/complaints/${CID}`) return json(r, 200, DTO[role]);
    if (p === '/api/logs/complaints') return json(r, 200, { items: [], total: 0 });
    if (p.startsWith('/api/catalogue/offices')) return json(r, 200, { items: [{ office_id: OFFICE, office_name: 'Registrar' }] });
    log.unmocked.push(`${req.method()} ${p}`);
    return json(r, 404, { error: { code: 'NOT_MOCKED', message: p } });
  });
  await ctx.addCookies([{ name: 'ccms_signed_in', value: '1', url: BASE }]);
  await page.goto(`${BASE}/complaints?open=${CID}`, { waitUntil: 'load', timeout: 90000 });
  return { ctx, page, log };
}

(async () => {
  const browser = await chromium.launch();
  try {
    for (const [role, name, email, sees] of [
      ['super_admin', 'Juan Dela Cruz', 'juan@gmail.com', true],
      ['office_head', 'J*** D***', 'j***@g***.com', true],
      ['executive', 'Hidden', 'Hidden', false],
      ['office_staff', 'Hidden', 'Hidden', false],
    ]) {
      const { ctx, page } = await open(browser, role);
      const sheet = page.getByTestId('complaint-sheet');
      if (!(await sheet.waitFor({ timeout: 60000 }).then(() => true).catch(() => false))) { ok(`${role}: the complaint opens`, false); await shot(page, `def11-${role}-failed`); await ctx.close(); continue; }
      ok(`${role}: name shows "${name}"`, (await page.getByTestId('complaint-contact-name').innerText()) === name);
      ok(`${role}: email shows "${email}"`, (await page.getByTestId('complaint-contact-email').innerText()) === email);
      ok(`${role}: email delivery ${sees ? 'shown' : 'not shown'}`, (await page.getByTestId('complaint-delivery').count()) === (sees ? 1 : 0));
      if (sees) ok(`${role}: "The citizen could not be emailed." shows`, (await page.getByTestId('complaint-could-not-email').innerText()) === 'The citizen could not be emailed.');
      await shot(page, `def11-${role}`);
      if (role === 'office_head') {
        await page.getByTestId('complaint-resolve').click();
        await page.locator('#complaint-reply').fill('x'.repeat(25));
        ok('DEF-14: the reply counter shows 25 / 2000', (await page.locator('#complaint-reply-count').innerText()).includes('25 / 2000'));
        await shot(page, 'def14-reply-counter');
      }
      await ctx.close();
    }
  } finally {
    await browser.close();
  }
})().catch((err) => { console.error(err); process.exitCode = 1; });

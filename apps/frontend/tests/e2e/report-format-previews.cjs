// Run against the development frontend. Browser API fixtures follow the office and own-log contracts.
// The Oversight integration tests separately exercise both endpoints against PostgreSQL.
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');

const base = process.env.BASE_URL || 'http://localhost:3000';
const office = '11111111-1111-4111-8111-111111111111';
const services = ['Clearance', 'Enrollment'];
const dates = { from: '2026-10-01', to: '2026-10-31', generated_at: '2026-11-01T00:00:00Z' };
const refs = Array.from({ length: 96 }, (_, i) => ({ tracking_no: i === 56 ? 'REF-57-2026-REGISTRAR-00098574312' : `REF-${i + 1}`, service_id: String(i % 2), office_id: office, status: 'COMPLETED', outcome: 'GRANTED' }));
const kpi = (n) => ({ received: n, results: { on_time: n, late_total: 0, on_time_rate: 100 }, finished_early: { count: 0, percent: 0 } });
const helpers = {
  summary: 'Displays aggregated service performance and transaction totals.',
  detailed: 'Displays individual transaction records and their compliance status.',
  combined: 'Includes both aggregated performance and individual transaction records.',
};

function officeReport(body) {
  return { ...dates, status: 'PREVIEW', office_id: body.wholeOffice ? null : office, office_name: 'Registrar', period_type: 'custom', figures: {
    total: kpi(refs.length), services: services.map((service_name, i) => ({ service_id: String(i), service_name, office_id: office, office_name: 'Registrar', ...kpi(refs.length / services.length) })),
    ...(body.reportFormat !== 'detailed' ? { ratings: { items: [{ service_id: '0', service_name: services[0], count: 8, average: 4.5 }], total_count: 8, average: 4.5 } } : {}),
    ...(body.reportFormat === 'summary' ? {} : { report_format: body.reportFormat, detail_records: refs.map((r) => ({ ...r,
      started_at: '2026-10-15T00:15:00Z', ended_at: '2026-10-15T01:15:00Z', elapsed_working_minutes: 60, is_compliant: true })) }),
  } };
}

function staffReport(format) {
  return { header: { ...dates, office_id: office, prepared_by: { name: 'Staff', role_label: 'Office Staff' } },
    report_format: format, totals: { transactions: refs.length, completed: refs.length, on_time: refs.length, early: 0, late: 0, open: 0, cancelled: 0 },
    transactions: refs.map((r) => ({ ...r, service_name: services[Number(r.service_id)], result: 'ON_TIME', started_manila: '2026-10-15 08:15', ended_manila: '2026-10-15 09:15', working_minutes: 60 })) };
}

// RowActionMenu closes when the viewport scrolls. Settle the trigger's scroll and font layout before sending input.
async function openMenu(page, trigger) {
  await trigger.scrollIntoViewIfNeeded();
  await trigger.focus();
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  });
  await page.keyboard.press('Enter');
}

async function chooseMenuItem(page, name) {
  const item = page.getByRole('menuitem', { name, exact: true });
  await item.evaluate((element) => element.focus({ preventScroll: true }));
  await page.keyboard.press('Enter');
}

async function testRole(browser, role, width, enabled = true) {
  const staff = role === 'office_staff';
  const ctx = await browser.newContext({ viewport: { width, height: 900 } });
  try {
    const page = await ctx.newPage();
    page.setDefaultTimeout(30000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
    const jwt = b64({ alg: 'none' }) + '.' + b64({ sub: 'format-tester', role, office_id: role === 'super_admin' ? null : office, full_name: 'Format Tester' }) + '.fixture';
    const posts = [];
    const saved = new Map();
    const previews = new Map();
    const basePath = staff ? '/api/logs/reports/personal' : '/api/logs/reports';
    await page.route('**/api/**', async (route) => {
      const path = new URL(route.request().url()).pathname;
      let data = { items: [], total: 0 };
      if (path === '/api/identity/auth/refresh') data = { access_token: jwt, expires_in: 900 };
      if (path === '/api/catalogue/offices') data = { items: [{ office_id: office, office_name: 'Registrar', office_code: 'REG', is_active: true }], total: 1 };
      if (path === '/api/operations/reports/my-log') data = staffReport('summary');
      if (path === '/api/logs/reports/submission-window') data = { opens_at: '2020-01-01T00:00:00Z', closes_at: '2099-01-01T00:00:00Z' };
      if (path.startsWith(basePath + '/') && !path.endsWith('submission-window')) {
        const [id, action] = path.slice(basePath.length + 1).split('/');
        if (saved.has(id)) {
          if (action === 'publish') Object.assign(saved.get(id), { status: 'PUBLISHED', published_at: dates.generated_at });
          data = saved.get(id);
        }
      }
      if (path === basePath) {
        if (route.request().method() === 'POST') {
          const body = route.request().postDataJSON();
          posts.push({ path, body });
          if (body.previewToken) {
            const snapshot = previews.get(body.previewToken);
            assert.ok(snapshot);
            assert.deepEqual(Object.keys(body), ['previewToken']);
            const id = 'saved-' + previews.size;
            data = staff ? { ...dates, report_id: id, office_id: office, status: 'DRAFT', kind: 'transaction', figures: snapshot }
              : { ...snapshot, report_id: id, status: 'SAVED', private_copy: role === 'super_admin', version: 1 };
            saved.set(id, data);
          } else {
            assert.equal(body.preview, true);
            const token = 'snapshot-' + (previews.size + 1);
            const snapshot = staff ? staffReport(body.reportFormat) : officeReport(body);
            previews.set(token, snapshot);
            data = { ...snapshot, preview_token: token };
          }
        } else {
          const items = [...saved.values()].filter((row) => !new URL(route.request().url()).searchParams.has('from') || row.status === 'DRAFT');
          data = { items, total: items.length, format_previews: enabled };
        }
      }
      await route.fulfill({ json: data });
    });
    await ctx.addCookies([{ name: 'ccms_signed_in', value: '1', url: base }]);
    for (const format of Object.keys(helpers)) {
      await page.goto(base + '/reports');
      await page.getByTestId('report-generate').click();
      const select = page.getByLabel('Report Format', { exact: true });
      if (!enabled) {
        assert.equal(await select.count(), 0);
        break;
      }
      await select.waitFor();
      assert.equal(await select.inputValue(), 'summary');
      if (!staff) {
        await page.getByTestId('report-for').selectOption('person');
        assert.equal(await select.count(), 0);
        await page.getByTestId('report-for').selectOption('office');
      }
      await select.selectOption(format);
      assert.equal(await page.locator('#report-format-help').textContent(), helpers[format]);
      const bounds = await select.boundingBox();
      assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= width);
      if (role === 'super_admin') {
        await page.locator('#rf-office').click();
        await page.getByRole('option', { name: 'All Offices', exact: true }).click();
      }
      const prefix = staff ? '#mlr-' : '#rf-';
      await page.locator(prefix + 'period').selectOption('custom');
      await page.locator(prefix + 'from').fill(dates.from);
      await page.locator(prefix + 'to').fill(dates.to);
      await page.getByTestId(staff ? 'my-log-run' : 'report-generate-confirm').click();
      await page.getByRole('button', { name: 'Done', exact: true }).click();
      if (format === 'summary') {
        await page.getByTestId(staff ? 'my-log-sheet' : 'report-onscreen-body').waitFor();
      } else {
        const preview = page.getByTestId('transaction-format-preview');
        await preview.waitFor();
        assert.equal(posts.at(-1).body.reportFormat, format);
        const { body } = posts.at(-1);
        assert.equal(body.preview, true);
        assert.equal(body.from, dates.from);
        assert.equal(body.to, dates.to);
        if (staff) assert.equal(body.kind, 'transaction');
        if (role === 'office_head') assert.equal(body.officeId, office);
        if (role === 'super_admin') assert.equal(body.wholeOffice, true);
        assert.equal(posts.at(-1).path, staff ? '/api/logs/reports/personal' : '/api/logs/reports');
        assert.equal(await preview.getByRole('heading', { name: 'Service Performance Summary', exact: true }).count(), format === 'combined' ? 1 : 0);
        const detail = preview.getByRole('table', { name: 'Detailed Transaction Records' });
        assert.equal(await detail.locator('tbody tr:has(td)').count(), 25);
        for (let offset = 25; offset < refs.length; offset += 25) await preview.getByRole('button', { name: 'Next page' }).click();
        assert.equal(await detail.locator('tbody tr:has(td)').count(), refs.length % 25);
        assert.equal(await detail.locator('tbody tr:has(td)').last().locator('td').first().innerText(), String(refs.length));
        await preview.getByText('Prepared by', { exact: false }).first().waitFor();
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
      }
      const menu = page.getByTestId(staff ? 'transaction-report-download-menu' : 'report-download-menu');
      await openMenu(page, menu);
      await page.getByRole('menuitem', { name: 'Print / Save as PDF' }).waitFor();
      await page.keyboard.press('Escape');
      const printFile = process.env.REPORT_PDF_DIR && path.join(process.env.REPORT_PDF_DIR, `${role}-${format}.pdf`);
      const pdf = await page.pdf({ path: printFile, preferCSSPageSize: true, printBackground: true });
      assert.equal(pdf.subarray(0, 4).toString(), '%PDF');
      if (format !== 'summary') {
        const rows = page.getByRole('table', { name: 'Detailed Transaction Records' }).locator('tbody tr:has(td)');
        const firstOnLastPage = Math.floor((refs.length - 1) / 25) * 25 + 1;
        await page.waitForFunction((first) => document.querySelector('table[aria-label="Detailed Transaction Records"] tbody tr:has(td) td')?.textContent === String(first), firstOnLastPage);
        assert.equal(await rows.count(), refs.length % 25, 'printing restores the current screen page');
      }
      if (staff && process.env.REPORT_PDF_DIR) {
        for (const [extension, label] of [['csv', 'Download CSV (.csv)'], ['xlsx', 'Download Excel (.xlsx)'], ['docx', 'Download Word (.docx)']]) {
          await openMenu(page, menu);
          const [download] = await Promise.all([page.waitForEvent('download'), chooseMenuItem(page, label)]);
          await download.saveAs(path.join(process.env.REPORT_PDF_DIR, `${role}-${format}.${extension}`));
        }
      }
      await page.getByTestId(staff ? 'transaction-report-save-draft' : 'report-save').click();
      await page.getByRole('button', { name: 'Done', exact: true }).click();
      await page.waitForURL((url) => url.searchParams.has(staff ? 'personal' : 'report'));
      await page.reload();
      const sheet = format === 'summary' ? page.getByTestId(staff ? 'my-log-sheet' : 'report-onscreen-body') : page.getByTestId('transaction-format-preview');
      await sheet.waitFor();
      if (format !== 'summary') {
        assert.equal(await sheet.getByText('Unsaved preview').count(), 0);
        assert.equal(await sheet.getByRole('table', { name: 'Detailed Transaction Records' }).locator('tbody tr:has(td)').count(), 25);
        assert.equal(await sheet.getByRole('heading', { name: 'Service Performance Summary' }).count(), format === 'combined' ? 1 : 0);
      }
      if (role !== 'super_admin') {
        await page.getByTestId(staff ? 'transaction-report-publish' : 'report-publish').click();
        await page.getByRole('alertdialog').getByTestId('result-confirm').click();
        await page.getByRole('button', { name: 'Done', exact: true }).click();
        await page.reload();
        await sheet.waitFor();
        if (format !== 'summary') await sheet.getByText('Published', { exact: true }).first().waitFor();
        assert.equal(await page.getByTestId(staff ? 'transaction-report-publish' : 'report-publish').count(), 0);
      }
    }
    if (enabled) {
      const id = [...saved.keys()].at(-1);
      await page.goto(base + '/reports');
      const actions = page.getByTestId('report-actions-' + id);
      await openMenu(page, actions);
      await chooseMenuItem(page, 'View');
      await page.getByRole('table', { name: 'Detailed Transaction Records' }).waitFor();
      if (role === 'office_head') {
        const current = saved.get(id);
        const prior = 'prior-version';
        Object.assign(current, { version: 2, supersedes_report_id: prior });
        saved.set(prior, { ...current, version: 1, status: 'SUPERSEDED', report_id: prior, supersedes_report_id: null,
          replaced_by_report_id: id, replaced_by_version: 2, figures: { ...current.figures, report_format: 'detailed' } });
        await page.reload();
        await page.getByRole('button', { name: 'Open previous version' }).click();
        await page.waitForURL((url) => url.searchParams.get('report') === prior);
        await page.getByText('Detailed Report', { exact: true }).waitFor();
        assert.equal(await page.getByRole('heading', { name: 'Service Performance Summary' }).count(), 0);
        await page.getByRole('button', { name: 'Open that version' }).click();
        await page.waitForURL((url) => url.searchParams.get('report') === id);
        await page.getByRole('heading', { name: 'Service Performance Summary' }).waitFor();
      }
    }
    assert.deepEqual(errors, []);
    console.log('PASS', role, width, enabled ? 'preview, save and reopen all formats' : 'rollout disabled');
  } finally {
    await ctx.close();
  }
}

(async () => {
  const browser = await chromium.launch();
  try {
    await testRole(browser, 'super_admin', 1280);
    await testRole(browser, 'office_head', 820);
    await testRole(browser, 'office_staff', 390);
    await testRole(browser, 'office_head', 820, false);
  } finally { await browser.close(); }
})().catch((e) => { console.error(e); process.exitCode = 1; });

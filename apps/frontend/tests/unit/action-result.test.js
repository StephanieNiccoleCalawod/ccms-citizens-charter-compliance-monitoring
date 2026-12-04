// One result dialog for explicit actions (submit, save, publish, import, generate, send): the shared rules.
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, it } from 'node:test';
import { dismissResult, getResult, getToasts, resetNotifications } from '../../src/lib/ui/notify.js';
import { failureKind, showActionFailure, showActionSuccess, showInvalidForm } from '../../src/lib/ui/action-result.js';

const read = (path) => readFileSync(fileURLToPath(new URL(`../../${path}`, import.meta.url)), 'utf8');
afterEach(() => resetNotifications());

describe('the failure kinds decide what Try again does', () => {
  it('invalid input, an unclear (maybe done) write, and a definite refusal', () => {
    assert.equal(failureKind({ status: 400, details: { email: 'x' } }), 'invalid');
    assert.equal(failureKind({ status: 422, details: { name: 'x' } }), 'invalid');
    assert.equal(failureKind({ code: 'NETWORK_ERROR' }), 'uncertain');
    assert.equal(failureKind({ status: 500 }), 'uncertain');
    assert.equal(failureKind({}), 'uncertain', 'no answer at all');
    assert.equal(failureKind({ status: 409, message: 'Exists' }), 'failed');
    assert.equal(failureKind({ status: 403 }), 'failed');
    assert.equal(failureKind({ status: 400 }), 'failed', 'a 400 without fields names nothing to fix');
  });
});

describe('success: one dialog with Done, never a toast', () => {
  it('shows the action title and message; Done runs the follow-up (e.g. open the preview)', () => {
    let opened = 0;
    showActionSuccess({ title: 'Report generated', message: 'The preview is ready.', onDone: () => { opened += 1; } });
    const r = getResult();
    assert.equal(r.variant, 'success');
    assert.equal(r.title, 'Report generated');
    assert.equal(r.confirmLabel, 'Done');
    assert.equal(getToasts().length, 0);
    dismissResult('done');
    assert.equal(opened, 1);
    assert.equal(getResult(), null);
  });
  it('a new result replaces the open one: only one dialog at a time', () => {
    showActionSuccess({ title: 'A', message: 'a' });
    showActionSuccess({ title: 'B', message: 'b' });
    assert.equal(getResult().title, 'B');
  });
});

describe('failure: one dialog with Try again and Close', () => {
  it('a definite refusal: Try again sends again', () => {
    let sent = 0;
    showActionFailure({ title: 'Unable to save office', err: { status: 409, message: 'Office name already exists.' }, retry: () => { sent += 1; } });
    const r = getResult();
    assert.equal(r.variant, 'error');
    assert.equal(r.message, 'Office name already exists.');
    assert.equal(r.retryLabel, 'Try again');
    assert.equal(r.confirmLabel, 'Close');
    dismissResult('retry');
    assert.equal(sent, 1);
  });

  it('invalid input: the standard message, and Try again / Close never send (they return to the form)', () => {
    let sent = 0;
    showActionFailure({ title: 'Unable to save account', err: { status: 400, details: { email: 'Enter a valid email address.' } }, retry: () => { sent += 1; }, focus: 'email' });
    assert.equal(getResult().message, 'Please check the highlighted fields and try again.');
    dismissResult('retry');
    showInvalidForm({ title: 'Unable to generate report', focus: 'rf-office' });
    dismissResult('close');
    assert.equal(sent, 0);
  });

  it('a conflict on a field says the server reason and returns to that field (sending it again would be refused)', () => {
    let sent = 0;
    showActionFailure({ title: 'Unable to save office', err: { status: 409, message: 'An office with this name already exists.', details: { office_name: 'x' } }, retry: () => { sent += 1; } });
    assert.equal(getResult().message, 'An office with this name already exists.');
    dismissResult('retry');
    assert.equal(sent, 0);
  });

  it('an inconclusive list lookup never confirms success or triggers a second write', () => {
    let sent = 0;
    let checked = 0;
    showActionFailure({ title: 'Unable to save', err: { code: 'NETWORK_ERROR' }, retry: () => { sent += 1; }, checkOutcome: () => { checked += 1; return false; } });
    assert.match(getResult().message, /check before trying again/);
    dismissResult('retry');
    assert.equal(checked, 0);
    assert.equal(sent, 0);
  });

  it('an unclear failure without a way to check: Try again does not send; a repeatable action is simply sent again', () => {
    let sent = 0;
    showActionFailure({ title: 'Unable to issue ticket', err: { code: 'NETWORK_ERROR' }, retry: () => { sent += 1; } });
    assert.match(getResult().message, /check before trying again/);
    dismissResult('retry');
    assert.equal(sent, 0);
    showActionFailure({ title: 'Unable to save report', err: { status: 500 }, retry: () => { sent += 1; }, repeatable: true });
    dismissResult('retry');
    assert.equal(sent, 1);
  });
});

describe('the result dialog follows the reference design', () => {
  const modal = read('src/components/feedback/ResultModal.js');
  it('green check with Done; red warning triangle with Try again and Close; one dialog drawn by the app shell', () => {
    assert.match(modal, /data-icon="check"/);
    assert.match(modal, /data-icon="warning"/);
    assert.match(modal, /dismissResult\('retry'\)[\s\S]*\{result\.retryLabel\}/);
    assert.match(modal, /data-testid="result-close"/);
    assert.match(modal, /onClose=\{\(\) => dismissResult\(isSuccess \? 'done' : 'close'\)\}/);
    assert.equal((read('src/components/layout/AppShell.js').match(/<ResultModal \/>/g) ?? []).length, 1);
  });
});

describe('every pictured action reports through the shared result (source checks)', () => {
  const cases = [
    ['src/components/transactions/StartTransactionForm.js', "title: 'Transaction started'", "title: START_FAILED"],
    ['src/components/queue/QueuePanel.js', "title: 'Ticket issued'", "title: 'Unable to issue ticket'"],
    ['src/components/reports/ReportsPage.js', "title: 'Report generated'", "title: 'Unable to generate report'"],
    ['src/components/reports/PeopleReport.js', "title: 'Report generated'", "title: 'Unable to generate report'"],
    ['src/components/reports/MyLogReport.js', "title: 'Report generated'", "title: 'Unable to generate report'"],
    ['src/components/reports/ReportView.js', "title: 'Report saved'", "title: 'Unable to publish report'"],
    ['src/app/accounts/page.js', "title: 'Account created'", "title: 'Unable to send invitation'"],
    ['src/app/offices/page.js', "'Office created'", "title: 'Unable to save office'"],
    ['src/app/services/page.js', "title: 'Service created'", "title: 'Unable to save service'"],
    ['src/app/registry/ImportPanel.js', "title: 'Registry imported'", "title: 'Unable to import registry'"],
    ['src/app/calendar/WorkingHoursModal.js', "title: 'Working hours published'", "title: 'Unable to save working hours'"],
    ['src/app/calendar/Holidays.js', 'showActionSuccess({ title: `${word}', 'title: saveFailedTitle(form)'],
  ];
  for (const [file, success, failure] of cases) {
    it(file, () => {
      const src = read(file);
      assert.ok(src.includes(success), success);
      assert.ok(src.includes(failure), failure);
    });
  }
  it('Generate Report says "Report generated" and opens the preview only after Done; "Report saved" is only for a save', () => {
    const page = read('src/components/reports/ReportsPage.js');
    assert.match(page, /title: 'Report generated',[\s\S]{0,200}onDone: \(\) => router\.push\('\/reports\/view'\)/);
    assert.doesNotMatch(page, /Report saved/);
    assert.match(read('src/components/reports/ReportView.js'), /async function save\(\)[\s\S]*title: 'Report saved'/);
  });
  it('Start outside working hours still asks first; the result comes only after Start anyway finishes', () => {
    const form = read('src/components/transactions/StartTransactionForm.js');
    assert.match(form, /confirmLabel="Start anyway"/);
    assert.match(form, /OUTSIDE_WORKING_TIME' && body\.confirmOutsideHours !== true\) \{[\s\S]{0,300}setOutsideDraft\(\{ body, reason: err\.details\?\.reason \?\? null \}\);\s*return;/);
    assert.match(form, /return sendStart\(\{ \.\.\.outsideDraft\.body, confirmOutsideHours: true \}\);/);
  });
});

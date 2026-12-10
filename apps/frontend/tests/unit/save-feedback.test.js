import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, it, mock } from 'node:test';
import { ERROR_MS, MAX_TOASTS, SUCCESS_MS, dismissResult, getResult, getToasts, notify, resetNotifications } from '../../src/lib/ui/notify.js';
import { MESSAGES, saveFailureMessage, savedMessage } from '../../src/lib/ui/save-feedback.js';

const read = (path) => readFileSync(fileURLToPath(new URL(`../../${path}`, import.meta.url)), 'utf8');
const apiError = (status, code, message = 'x', details = null) => Object.assign(new Error(message), { name: 'ApiError', status, code, details });

afterEach(() => {
  mock.timers.reset();
  resetNotifications();
});

describe('the success sentence', () => {
  it('names the record and the operation', () => {
    assert.equal(savedMessage('Transaction', 'created'), 'Transaction created successfully.');
    assert.equal(savedMessage('Office', 'updated'), 'Office updated successfully.');
    assert.equal(savedMessage('Account', 'created'), 'Account created successfully.');
    assert.equal(savedMessage('Service', 'updated'), 'Service updated successfully.');
    assert.equal(savedMessage('Holiday', 'created'), 'Holiday created successfully.');
    assert.equal(savedMessage('Suspension', 'updated'), 'Suspension updated successfully.');
    assert.equal(savedMessage('Document', 'deleted'), 'Document deleted successfully.');
    assert.equal(savedMessage('', 'created'), 'Record created successfully.');
  });
});

describe('the one sentence for a failed save', () => {
  it('401 and 403 say the person is not authorized, with no server detail', () => {
    assert.equal(saveFailureMessage(apiError(403, 'FORBIDDEN', 'Insufficient role at /srv/x.js:1')), MESSAGES.unauthorized);
    assert.equal(saveFailureMessage(apiError(401, 'UNAUTHORIZED')), 'You are not authorized to perform this action.');
  });
  it('no connection says it could not connect; a server error says something went wrong and hides the detail', () => {
    assert.equal(saveFailureMessage(apiError(undefined, 'NETWORK_ERROR', 'Cannot reach the server.')), 'Unable to connect to the server. Please try again.');
    assert.equal(saveFailureMessage(apiError(500, 'INTERNAL_ERROR', 'pg: relation "offices" does not exist')), 'Something went wrong while saving. Please try again.');
    assert.equal(saveFailureMessage(apiError(503, 'X', 'boom')), MESSAGES.server);
  });
  it('a duplicate keeps the server\'s own sentence when it is clear, else the generic one', () => {
    assert.equal(saveFailureMessage(apiError(409, 'OFFICE_CODE_EXISTS', 'Office code already exists')), 'Office code already exists');
    assert.equal(saveFailureMessage(apiError(409, 'X', '')), 'This record already exists.');
    assert.equal(saveFailureMessage(apiError(409, 'X', 'at db.js:12 SELECT * FROM offices')), 'This record already exists.');
  });
  it('400 and 422 with field errors prompt to check the highlighted fields (the details sit under the fields)', () => {
    assert.equal(saveFailureMessage(apiError(400, 'VALIDATION_ERROR', 'Please correct the highlighted fields', { office_name: 'required' })), 'Please check the highlighted fields and try again.');
    assert.equal(saveFailureMessage(apiError(422, 'X', 'x', { a: 'b' })), MESSAGES.validation);
  });
  it('a clear message without fields is kept (the page\'s own, then the server\'s); the rest is the unknown-error sentence', () => {
    assert.equal(saveFailureMessage(apiError(400, 'X', 'Services need at least one standard'), 'Own sentence'), 'Own sentence');
    assert.equal(saveFailureMessage(apiError(404, 'NOT_FOUND', 'Office not found')), 'Office not found');
    assert.equal(saveFailureMessage(apiError(404, 'X', 'TypeError: undefined is not a function')), 'Failed to save changes. Please try again.');
    assert.equal(saveFailureMessage(null), 'Failed to save changes. Please try again.');
    assert.equal(saveFailureMessage(apiError(418, 'X', '')), MESSAGES.unknown);
  });
  it('never lets internals through: stack traces, SQL, paths', () => {
    for (const bad of ['at handler (/srv/app/route.js:10:5)', 'SELECT * FROM accounts', 'Error: relation "x" does not exist', 'TypeError: x', 'node_modules/foo']) {
      assert.doesNotMatch(saveFailureMessage(apiError(400, 'X', bad)), /SELECT|relation|TypeError|node_modules|route\.js/, bad);
    }
  });
});

describe('the notification store (toasts: messages that are not about data)', () => {
  it('shows a success once, and the same message twice in a row is still one notification', () => {
    notify.toast.success('Office created successfully.');
    notify.toast.success('Office created successfully.');
    assert.equal(getToasts().length, 1);
    assert.deepEqual([getToasts()[0].kind, getToasts()[0].message], ['success', 'Office created successfully.']);
  });
  it('keeps a success and an error apart, at most three at a time, and ignores empty messages', () => {
    notify.toast.success('a');
    notify.toast.error('b');
    notify.toast.success('c');
    notify.toast.error('d');
    assert.equal(getToasts().length, MAX_TOASTS);
    assert.deepEqual(getToasts().map((t) => t.message), ['b', 'c', 'd']);
    assert.equal(notify.toast.success('   '), null);
    assert.equal(notify.toast.error(undefined), null);
  });
  it('can be dismissed, and goes away by itself (success 5 s, error 8 s)', () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    const id = notify.toast.success('Saved');
    notify.toast.error('Failed');
    notify.dismiss(id);
    assert.deepEqual(getToasts().map((t) => t.message), ['Failed']);
    notify.toast.success('Again');
    mock.timers.tick(SUCCESS_MS);
    assert.deepEqual(getToasts().map((t) => t.message), ['Failed']);
    mock.timers.tick(ERROR_MS - SUCCESS_MS);
    assert.equal(getToasts().length, 0);
  });
});

describe('DEF-08: data changes end in the Success or Failed dialog; Tier 1 asks first', () => {
  it('notify.success and notify.error open the result dialog, never a toast', () => {
    notify.success('Office saved.');
    assert.deepEqual([getResult().variant, getResult().title, getResult().message], ['success', 'Success', 'Office saved.']);
    assert.equal(getToasts().length, 0);
    notify.error('The office could not be saved.');
    assert.deepEqual([getResult().variant, getResult().title, getResult().confirmLabel], ['error', 'Failed', 'Close']);
    assert.equal(getToasts().length, 0);
    assert.equal(notify.success('  '), null);
  });
  it('notify.confirm asks first; confirming runs the action once, even on a double click', () => {
    let runs = 0;
    notify.confirm({ title: 'Reactivate office?', message: 'It will be offered again.', confirmLabel: 'Reactivate', onConfirm: () => { runs += 1; } });
    assert.deepEqual([getResult().variant, getResult().title, getResult().confirmLabel, getResult().danger], ['confirm', 'Reactivate office?', 'Reactivate', false]);
    dismissResult('confirm');
    dismissResult('confirm');
    assert.equal(runs, 1);
    assert.equal(getResult(), null);
  });
  it('Cancel closes without running the action; a danger confirm is marked', () => {
    let runs = 0;
    notify.confirm({ message: 'Delete it?', danger: true, onConfirm: () => { runs += 1; } });
    assert.equal(getResult().danger, true);
    dismissResult();
    dismissResult('confirm');
    assert.equal(runs, 0);
  });
  it('the confirm button closes and runs through the store, and carries a test id', () => {
    const modal = read('src/components/feedback/ResultModal.js');
    assert.ok(modal.includes("const confirm = () => dismissResult('confirm');"));
    assert.ok(modal.includes('data-testid="result-confirm"'));
  });
});

describe('the toast and the save button (source checks, not a browser)', () => {
  const toaster = read('src/components/feedback/Toaster.js');
  const button = read('src/components/ui/SubmitButton.js');
  it('the toaster is drawn once, by the app shell, above modals, with a green check for success and a red alert for errors', () => {
    assert.ok(read('src/components/layout/AppShell.js').includes('<Toaster />'));
    assert.equal([...read('src/components/layout/AppShell.js').matchAll(/<Toaster/g)].length, 1);
    assert.ok(toaster.includes('z-[90]'));
    assert.ok(toaster.includes('border-emerald-200 bg-emerald-50') && toaster.includes('border-red-200 bg-red-50'));
    assert.ok(toaster.includes('CheckCircle') && toaster.includes('AlertCircle'));
    assert.ok(toaster.includes("role: 'status'") && toaster.includes("role: 'alert'"));
    assert.ok(toaster.includes('aria-label="Dismiss notification"'));
  });
  it('the save button shows a spinner and the busy label, and is disabled while busy', () => {
    // SubmitButton is a preset of the shared <Button>, which owns the loading behaviour for every CCMS button.
    const shared = read('src/components/ui/Button.js');
    assert.ok(button.includes("import Button from './Button.js'"));
    assert.ok(button.includes('loading={busy} loadingLabel={busyLabel} disabled={disabled}'));
    assert.ok(read('src/components/ui/Spinner.js').includes('animate-spin'));
    assert.ok(shared.includes('{busy ? <Spinner /> : leadingIcon}'));
    assert.ok(shared.includes('disabled={busy || disabled}'));
    assert.ok(shared.includes('aria-busy={busy || undefined}'));
    assert.ok(shared.includes('{busy && loadingLabel ? loadingLabel : children}'));
  });
});

const MODALS = [
  // [name, file, success titles expected in the file, submit form expected]
  ['Add / Edit Account', 'src/app/accounts/page.js', ["title: 'Account created'", "title: 'Account updated'"], 'account-form'],
  ['Add / Edit Office', 'src/app/offices/page.js', ["form.id ? 'Office updated' : 'Office created'"], 'office-form'],
  ['Add / Edit Service', 'src/app/services/page.js', ["title: 'Service updated'", "title: 'Service created'"], 'service-form'],
  ['Edit Service, Add Document, Add standard version (details)', 'src/app/services/[id]/page.js', ["title: 'Service updated'", "'Document updated' : 'Document added'", "title: 'Standard version added'"], 'edit-service-form'],
  ['Add / Edit Holiday and Suspension', 'src/app/calendar/Holidays.js', ["'Suspension' : 'Holiday'"], 'exception-form'],
  ['Add Transaction', 'src/components/transactions/StartTransactionForm.js', ["...addedMessage(transaction)"], null],
];

// Every save in these modals reports its outcome in the ONE result dialog (lib/ui/action-result.js): success only after the
// server answered, a failure with Try again and Close, and never a toast for the same result.
describe('every save modal on the six pages reports its result the same way (source checks, not a browser)', () => {
  for (const [name, file, successes, formId] of MODALS) {
    const src = read(file);
    it(`${name}: one result dialog after the server answers, no toast for the same result, loading button`, () => {
      assert.match(src, /import \{[^}]*showActionSuccess[^}]*\} from '[./]+lib\/ui\/action-result\.js'/, 'uses the shared action result');
      for (const sentence of successes) assert.ok(src.includes(sentence), sentence);
      assert.ok(src.includes('showActionFailure({'), 'a failure dialog');
      // Status actions (deactivate, reset, delete) keep their toasts; a save never does.
      assert.doesNotMatch(src, /notify\.success\(savedMessage\('[^']+', (form\.id|doc\.document_id|'created'|'updated')|notify\.error\(saveFailureMessage\(\{ status: 400|notify\.error\(MESSAGES\.validation\)/, 'no toast for a save result');
      if (formId) assert.ok(src.includes(`form="${formId}"`) || src.includes(`id="${formId}"`));
      assert.ok(!/setNotice\(/.test(src), 'no second, page-level success message');
    });
    it(`${name}: success comes after the request, the form is kept on a failure`, () => {
      const calls = [...src.matchAll(/showActionSuccess\(/g)].map((m) => m.index);
      assert.ok(calls.length > 0);
      for (const at of calls) {
        const before = src.slice(Math.max(0, at - 1500), at);
        assert.ok(before.includes('await ') || /function (started|exceptionSaved)\(/.test(before), 'success follows an awaited request');
      }
      // In the catch that reports a failure the form is never closed, except inside checkOutcome once it found the record saved.
      for (const m of src.matchAll(/\} catch \((err|failure)\) \{/g)) {
        // The catch body ends at its finally, or at the next function of the component (a catch without a finally).
        const ends = ['} finally', '\n  async function ', '\n  function ', '\n  const '].map((t) => src.indexOf(t, m.index)).filter((i) => i > 0);
        const body = src.slice(m.index, ends.length ? Math.min(...ends) : m.index + 2000);
        const beforeCheck = body.split('checkOutcome')[0];
        for (const closer of ['setForm(null)', 'setEditForm(null)', 'setDoc(null)']) assert.ok(!beforeCheck.includes(closer), `${closer} not in a failure`);
      }
    });
  }

  it('a double click sends one request: each save is guarded by a ref, a busy flag or the single-submit helper', () => {
    assert.ok(read('src/app/accounts/page.js').includes('if (busy) return; // one request at a time'));
    assert.ok(read('src/app/offices/page.js').includes('if (busyRef.current) return; // one request at a time'));
    assert.ok(read('src/app/services/page.js').includes('return once(async () => {'));
    assert.ok(read('src/app/services/[id]/page.js').includes('return once(async () => {'));
    assert.ok(read('src/app/calendar/Holidays.js').includes('if (!canWrite || saving) return;'));
    const start = read('src/components/transactions/StartTransactionForm.js');
    assert.match(start, /async function sendStart\(body\)\s*{\s*if \(submittingRef\.current\) return;\s*submittingRef\.current = true;/);
  });
  it('the confirmations that change data also report: deactivate, reactivate, reset, delete', () => {
    assert.ok(read('src/app/accounts/page.js').includes('was deactivated and signed out.') && read('src/app/accounts/page.js').includes('was reactivated.'));
    assert.ok(read('src/app/offices/page.js').includes("savedMessage('Office', active ? 'reactivated' : 'deactivated')"));
    assert.ok(read('src/app/services/page.js').includes("savedMessage('Service', active ? 'reactivated' : 'deactivated')"));
    assert.ok(read('src/app/services/[id]/page.js').includes("savedMessage('Document', 'deleted')"));
    assert.ok(read('src/app/calendar/Holidays.js').includes("'deleted'"));
  });
  it('the transaction actions (hold, resume, complete, cancel) send success and error to the same toast; warnings stay as banners', () => {
    const detail = read('src/components/transactions/TransactionDetail.js');
    assert.ok(detail.includes("if (next?.variant === 'success') notify.success(next.message);"));
    assert.ok(detail.includes("else if (next?.variant === 'error') notify.error(next.message);"));
    assert.ok(detail.includes('else setBanner(next);'));
  });
  it('the Add Transaction page no longer keeps its own success banner, and the Logs page has no save modal to change', () => {
    assert.ok(!read('src/app/transactions/page.js').includes('setCreated'));
    assert.ok(!/method: '(POST|PUT|PATCH|DELETE)'/.test(read('src/app/logs/page.js')));
  });
});

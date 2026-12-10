// DEF-08: Tier 1 actions ask first; data changes end in the Success or Failed dialog (source checks, not a browser).
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { CONFIRM } from '../../src/lib/ui/tier1-confirm.js';

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');

describe('DEF-08 Tier 1 confirms that were missing', () => {
  it('the wording', () => {
    assert.deepEqual(CONFIRM.addTransaction(false), { title: 'Add transaction?', message: 'The time count starts when the transaction is added.', confirmLabel: 'Add transaction' });
    assert.equal(CONFIRM.addTransaction(true).confirmLabel, 'Record past transaction');
    assert.equal(CONFIRM.resume().title, 'Resume transaction?');
    assert.equal(CONFIRM.publish().confirmLabel, 'Publish');
    assert.match(CONFIRM.reactivateAccount('Ana Cruz').message, /^Ana Cruz will be able to sign in again\.$/);
    assert.match(CONFIRM.reactivateOffice('Registrar').message, /^Registrar will be offered again/);
    assert.match(CONFIRM.reactivateCounter('Window 1').message, /^"Window 1" will be offered again/);
  });
  it('each action goes through notify.confirm', () => {
    const uses = {
      'src/components/transactions/StartTransactionForm.js': 'notify.confirm({ ...CONFIRM.addTransaction(false), onConfirm: () => sendStart(body) })',
      'src/components/transactions/StartTransactionForm.js#past': 'notify.confirm({ ...CONFIRM.addTransaction(true), onConfirm: () => sendStart(body) })',
      'src/components/transactions/TransactionDetail.js': 'notify.confirm({ ...CONFIRM.resume(), onConfirm: confirmResume })',
      'src/components/reports/ReportView.js': 'notify.confirm({ ...CONFIRM.publish(), onConfirm: publish })',
      'src/app/accounts/page.js': 'notify.confirm({ ...CONFIRM.reactivateAccount(account.full_name), onConfirm: () => reactivate(account) })',
      'src/app/offices/page.js': 'notify.confirm({ ...CONFIRM.reactivateOffice(office.office_name), onConfirm: () => setActive(office, true) })',
      'src/app/settings/Counters.js': 'notify.confirm({ ...CONFIRM.reactivateCounter(counter.label), onConfirm: () => setActive(counter, true) })',
    };
    for (const [file, call] of Object.entries(uses)) assert.ok(read(file.split('#')[0]).includes(call), file);
    assert.equal(read('src/components/reports/ReportView.js').split('notify.confirm({ ...CONFIRM.publish()').length - 1, 2, 'both Publish buttons ask');
  });
  it('counters report the result in the dialog', () => {
    const counters = read('src/app/settings/Counters.js');
    assert.ok(counters.includes("notify.success(savedMessage('Counter', active ? 'reactivated' : 'deactivated'));"));
    assert.ok(counters.includes('notify.error(saveFailureMessage(err, counterErrorResult(err).message));'));
  });
  it('queue actions and load failures stay toasts (not about data changes)', () => {
    const queue = read('src/components/queue/QueuePanel.js');
    assert.doesNotMatch(queue, /notify\.(success|error)\(/);
    assert.ok(queue.includes('notify.toast.success('));
    for (const f of ['src/components/dashboard/ServiceCharterPanel.js', 'src/components/dashboard/ServiceLateRateMatrix.js']) assert.ok(read(f).includes("notify.toast.error(failure?.message || 'Detail could not be loaded.')"), f);
  });
});

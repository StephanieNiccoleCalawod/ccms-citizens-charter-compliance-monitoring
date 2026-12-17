// Final revisions (December 14, 2026), front end:
//   REV-02 the Queue / Ticketing module is gone (no pages, menu item, ticket picker, ticket number, queue wait or office QR).
//   REV-03 Super Admin reads transactions but never starts, holds, resumes, completes, cancels, rates or attaches a receipt;
//          Cancel is the Office Head's only. Operations enforces all of it (403); these are the screen's own checks.
import { strict as assert } from 'node:assert';
import { existsSync, readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { ROLES } from 'ccms-shared/roles';
import { TRANSACTION_CANCEL_ROLES, TRANSACTION_OPERATOR_ROLES, TRANSACTION_PAGE_ROLES, appNavForRole, isTransactionReadOnly } from '../../src/lib/auth/permissions.js';
import { CANCEL_ROLES, canCancel } from '../../src/lib/ui/cancel-transaction.js';
import { canChangeReceipts, canSeeReceipts } from '../../src/lib/ui/receipts.js';
import { EMPTY_START_FORM, buildStartBody, startErrorResult } from '../../src/lib/ui/start-transaction.js';
import { tilesFor } from '../../src/lib/ui/kpi-home.js';
import { ADD_NOT_ALLOWED_MESSAGE, ADD_NOT_ALLOWED_NOTICE } from '../../src/lib/ui/transaction-list.js';

const src = (p) => new URL(`../../src/${p}`, import.meta.url);
const read = (p) => readFileSync(src(p), 'utf8');
const ALL_ROLES = [ROLES.SUPER_ADMIN, ROLES.OFFICE_HEAD, ROLES.OFFICE_STAFF, ROLES.EXECUTIVE];

describe('REV-02: the Queue / Ticketing module is removed', () => {
  it('has no queue pages, components or helpers left', () => {
    for (const path of [
      'app/queue/page.js', 'app/queue/take/page.js', 'app/queue/[officeCode]/now-serving/page.js', 'components/queue/QueuePanel.js',
      'components/offices/OfficeQr.js', 'lib/api/queue.js', 'lib/api/now-serving.js', 'lib/ui/queue.js', 'lib/ui/now-serving.js',
      'lib/ui/queue-qr.js', 'lib/ui/device-token.js',
    ]) assert.equal(existsSync(src(path)), false, path);
  });

  it('no role has a Queue menu item', () => {
    for (const role of ALL_ROLES) assert.ok(!appNavForRole(role).some((item) => item.href.startsWith('/queue')), role);
  });

  it('Add transaction has no ticket picker and never sends a ticket', () => {
    assert.equal('queue_ticket_id' in EMPTY_START_FORM, false);
    const body = buildStartBody({ form: { ...EMPTY_START_FORM, service_id: 's1', client_type: 'STUDENT', queue_ticket_id: 'old' }, countersEnabled: false });
    assert.equal('queue_ticket_id' in body, false);
    assert.notEqual(startErrorResult({ status: 409, code: 'QUEUE_TICKET_USED', message: 'x' }).kind, 'queue_ticket');
    const form = read('components/transactions/StartTransactionForm.js');
    assert.ok(!/queue|ticket/i.test(form), 'no queue or ticket left in the form');
  });

  it('transaction detail, the dashboard tiles and the Offices page show no ticket, queue wait or QR', () => {
    assert.ok(!/queue_ticket|queue_wait/.test(read('components/transactions/TransactionDetail.js')));
    assert.ok(!tilesFor({ queue_wait: { measured: 3, average_minutes: 4 } }).some((tile) => tile.key === 'queue_wait'));
    assert.ok(!/queue_wait/.test(read('components/dashboard/office-head/OperationsTab.js')));
    assert.ok(!/qrOffice|OfficeQr|\/queue\//.test(read('app/offices/page.js')));
  });
});

describe('REV-03: Super Admin no longer works on transactions', () => {
  it('only Office Head and Office Staff operate; Super Admin still reads every office (not the Executive allowlist view)', () => {
    assert.deepEqual([...TRANSACTION_OPERATOR_ROLES].sort(), [ROLES.OFFICE_HEAD, ROLES.OFFICE_STAFF].sort());
    assert.ok(TRANSACTION_PAGE_ROLES.includes(ROLES.SUPER_ADMIN));
    assert.equal(isTransactionReadOnly(ROLES.SUPER_ADMIN), false);
  });

  it('Cancel is the Office Head\'s only (PM decision, December 14, 2026)', () => {
    assert.deepEqual(CANCEL_ROLES, [ROLES.OFFICE_HEAD]);
    assert.deepEqual([...TRANSACTION_CANCEL_ROLES], [ROLES.OFFICE_HEAD]);
    for (const role of [ROLES.SUPER_ADMIN, ROLES.OFFICE_STAFF, ROLES.EXECUTIVE]) assert.equal(canCancel({ status: 'IN_PROGRESS' }, role), false, role);
    assert.equal(canCancel({ status: 'ON_HOLD' }, ROLES.OFFICE_HEAD), true);
  });

  it('Super Admin may view a proof of payment but not attach or delete one', () => {
    assert.equal(canSeeReceipts(ROLES.SUPER_ADMIN), true);
    assert.equal(canChangeReceipts(ROLES.SUPER_ADMIN), false);
    for (const role of [ROLES.OFFICE_HEAD, ROLES.OFFICE_STAFF]) assert.equal(canChangeReceipts(role), true, role);
    assert.equal(canChangeReceipts(ROLES.EXECUTIVE), false);
    const panel = read('components/transactions/ReceiptPanel.js');
    assert.match(panel, /\{canChange && \(status !== 'COMPLETED'/);
    assert.match(panel, /\{canChange && !state\.loading && !receipt && !state\.message \? \(\s*<form/);
  });

  it('the detail offers no action, rating code or acknowledgement slip to Super Admin', () => {
    const detail = read('components/transactions/TransactionDetail.js');
    assert.ok(detail.includes('const canOperate = TRANSACTION_OPERATOR_ROLES.includes(role);'));
    assert.ok(detail.includes('{canOperate && !outcomeUnknown && (canHold('));
    assert.ok(detail.includes("{canOperate && tx.status === 'COMPLETED' ? <RatingCodePanel"));
    assert.match(detail, /\{!canOperate \? null : \(\s*<p className="mt-2">\s*<Link href=\{`\/transactions\/\$\{tx\.transaction_id\}\/acknowledgement`\}/);
  });

  it('/transactions/new sends Super Admin back to the list, which says why', () => {
    const page = read('app/transactions/new/page.js');
    assert.match(page, /router\.replace\(`\/transactions\?notice=\$\{ADD_NOT_ALLOWED_NOTICE\}`\)/);
    assert.equal(ADD_NOT_ALLOWED_NOTICE, 'add-not-allowed');
    assert.match(ADD_NOT_ALLOWED_MESSAGE, /Office Heads and Office Staff/);
    const list = read('app/transactions/page.js');
    assert.ok(list.includes("new URLSearchParams(address).get('notice') === ADD_NOT_ALLOWED_NOTICE"));
    assert.ok(list.includes('<StatusBanner variant="info" message={notice}'));
  });
});

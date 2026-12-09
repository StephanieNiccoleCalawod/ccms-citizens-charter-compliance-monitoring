// DEF-14: every character counter shows the server's own limit, from ccms-shared/text-limits, never a second frontend number.
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { TEXT_LIMITS } from 'ccms-shared/text-limits';
import { REASON_MAX as ACCESS_REASON_MAX } from '../../src/lib/ui/access.js';
import { BACKDATE_REASON_MAX } from '../../src/lib/ui/backdate.js';
import { CANCEL_REASON_MAX } from '../../src/lib/ui/cancel-transaction.js';
import { REPLY_MAX } from '../../src/lib/ui/complaint-handling.js';
import { LIMITS } from '../../src/lib/ui/complaints.js';
import { DISAPPROVAL_REASON_MAX } from '../../src/lib/ui/complete-transaction.js';
import { HOLD_REASON_MAX } from '../../src/lib/ui/hold-transaction.js';
import { REGISTRY_NOTE_MAX } from '../../src/lib/ui/start-transaction.js';

const read = (p) => readFileSync(new URL(`../../src/${p}`, import.meta.url), 'utf8');

describe('DEF-14: the counters use the shared server limits', () => {
  it('each frontend limit is the TEXT_LIMITS number', () => {
    assert.equal(LIMITS.description, TEXT_LIMITS.complaintDescription);
    assert.equal(REPLY_MAX, TEXT_LIMITS.complaintReply);
    assert.equal(ACCESS_REASON_MAX, TEXT_LIMITS.accessRequestReason);
    assert.equal(HOLD_REASON_MAX, TEXT_LIMITS.transactionReason);
    assert.equal(CANCEL_REASON_MAX, TEXT_LIMITS.transactionReason);
    assert.equal(BACKDATE_REASON_MAX, TEXT_LIMITS.transactionReason);
    assert.equal(DISAPPROVAL_REASON_MAX, TEXT_LIMITS.disapprovalReason);
    assert.equal(REGISTRY_NOTE_MAX, TEXT_LIMITS.registryNote);
  });

  it('every longer text field has the shared counter with its limit, and the same number as maxLength', () => {
    const fields = [
      ['components/complaints/ComplaintForm.js', 'c-description-count', 'LIMITS.description'],
      ['components/complaints/ComplaintsPage.js', 'complaint-reply-count', 'REPLY_MAX'],
      ['components/access/AccessPage.js', 'acc-reason-count', 'REASON_MAX'],
      ['components/transactions/TransactionDetail.js', 'hold-reason-count', 'HOLD_REASON_MAX'],
      ['components/transactions/TransactionDetail.js', 'cancel-reason-count', 'CANCEL_REASON_MAX'],
      ['components/transactions/TransactionDetail.js', 'complete-disapproval-reason-count', 'DISAPPROVAL_REASON_MAX'],
      ['components/transactions/TransactionDetail.js', 'complete-end-reason-count', 'BACKDATE_REASON_MAX'],
      ['components/transactions/StartTransactionForm.js', 'start-past-reason-count', 'BACKDATE_REASON_MAX'],
      ['components/transactions/RegistryPicker.js', 'start-registry-note-count', 'REGISTRY_NOTE_MAX'],
    ];
    for (const [file, id, max] of fields) {
      const src = read(file);
      assert.ok(src.includes(`<CharCounter id="${id}"`), `${file}: ${id}`);
      assert.ok(new RegExp(`<CharCounter id="${id}" value=\\{[^}]+\\} max=\\{${max.replace('.', '\\.')}\\} />`).test(src), `${file}: ${id} uses ${max}`);
      assert.ok(src.includes(`maxLength={${max}}`), `${file}: maxLength is ${max}`);
    }
    assert.doesNotMatch(read('components/transactions/TransactionDetail.js'), /maxLength=\{500\}/, 'no hard-coded limit left');
  });

  it('the counter shows used / max and only announces near the limit', () => {
    const counter = read('components/forms/CharCounter.js');
    assert.match(counter, /\{used\} \/ \{max\}/);
    assert.match(counter, /aria-live="polite"/);
    assert.match(counter, /near \?/);
  });
});

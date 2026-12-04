import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import { smsSyncNotice } from '../../src/lib/api/calendar.js';

const read = (path) => readFileSync(fileURLToPath(new URL(`../../${path}`, import.meta.url)), 'utf8');

describe('Calendar page notice about the Academic Compliance and Monitoring System (ACMS)', () => {
  it('says nothing when there is no issue', () => {
    assert.equal(smsSyncNotice(null), null);
    assert.equal(smsSyncNotice({ sms_issue: null }), null);
    assert.equal(smsSyncNotice({}), null);
  });

  it('a refused key is its own state and says sending stops until the key is fixed', () => {
    const notice = smsSyncNotice({ sms_issue: { state: 'KEY_REJECTED', at: '2026-11-06T10:00:00.000Z' } });
    assert.equal(notice.state, 'KEY_REJECTED');
    assert.match(notice.text, /Academic Compliance and Monitoring System \(ACMS\) refused the key/);
    assert.match(notice.text, /until the key is fixed/);
  });

  it('another failure says it is retried and the changes are saved', () => {
    const notice = smsSyncNotice({ sms_issue: { state: 'FAILED' } });
    assert.equal(notice.state, 'FAILED');
    assert.match(notice.text, /Academic Compliance and Monitoring System \(ACMS\) failed/);
    assert.match(notice.text, /retried automatically/);
    assert.match(notice.text, /changes are saved/);
  });

  it('never names SMS as Audit, and prints nothing from the service', () => {
    for (const state of ['KEY_REJECTED', 'FAILED']) assert.doesNotMatch(smsSyncNotice({ sms_issue: { state, message: 'secret detail' } }).text, /audit|secret detail/i);
  });

  it('the panel shows the notice and reads the new received-at field', () => {
    // The panel builds its cards in lib/ui/sync-status.js, which reads the notice and the received-at field.
    const panel = read('src/app/settings/connected-systems/SyncPanel.js');
    const helper = read('src/lib/ui/sync-status.js');
    assert.match(panel, /systemCards\(data\)/);
    assert.match(helper, /smsSyncNotice\(status\)/);
    assert.match(helper, /sms_last_received/);
    assert.match(helper, /testId: 'sms-notice'/);
    assert.match(panel, /data-testid=\{card\.testId\}/);
  });
});

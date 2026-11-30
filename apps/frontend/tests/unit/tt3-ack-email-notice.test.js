import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { ackEmailNotice } from '../../src/lib/ui/acknowledgement.js';

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');

describe('TT3 acknowledgement email notice', () => {
  it('says plainly when the email is waiting or failed, and always points to the slip', () => {
    assert.match(ackEmailNotice({ acknowledgement_email_status: 'PENDING' }).text, /not been sent yet.*print the slip/);
    const failed = ackEmailNotice({ acknowledgement_email_status: 'FAILED' });
    assert.equal(failed.tone, 'warning');
    assert.match(failed.text, /print the slip/);
    assert.doesNotMatch(failed.text, /FAILED|PENDING/);
  });
  it('says nothing when sent or when there is no email', () => {
    assert.equal(ackEmailNotice({ acknowledgement_email_status: 'SENT' }), null);
    assert.equal(ackEmailNotice({}), null);
  });
});

describe('Wave 3 slip, payment receipt, and public rating wording (source checks)', () => {
  it('keeps Acknowledgement slip distinct from Proof of payment and includes the rating block', () => {
    const slip = read('src/components/transactions/AcknowledgementSlip.js');
    const ackPage = read('src/app/transactions/[id]/acknowledgement/page.js');
    const rate = read('src/components/ratings/RatePage.js');
    const receipt = read('src/components/transactions/ReceiptPanel.js');
    assert.match(ackPage, /title="Acknowledgement slip"/);
    assert.match(slip, />Acknowledgement slip</);
    assert.match(slip, /label="Office"/);
    assert.match(slip, /data-testid="ack-rating-block"/);
    assert.match(slip, /getTransactionRatingCode/);
    assert.match(rate, />Rating code</);
    assert.doesNotMatch(rate, /Code from your receipt/);
    assert.match(receipt, /Proof of payment/);
    assert.match(receipt, /Official receipt \(OR\) number/);
    assert.match(receipt, /Date on official receipt/);
  });
});

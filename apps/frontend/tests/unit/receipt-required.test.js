import assert from 'node:assert/strict';
import { it } from 'node:test';
import { completionPaymentMessage, completeErrorResult } from '../../src/lib/ui/complete-transaction.js';
it('blocks fee completion until uploaded, permits no-fee/old Core, and rejects stale payment state', () => {
  const state = { transactionId: 't', loading: false, hasFee: true, hasReceipt: false };
  assert.match(completionPaymentMessage('t', state), /Attach the proof/);
  assert.equal(completionPaymentMessage('t', { ...state, hasReceipt: true }), null);
  assert.equal(completionPaymentMessage('t', { ...state, hasFee: false }), null);
  assert.equal(completionPaymentMessage('t', { ...state, hasFee: undefined }), null);
  assert.match(completionPaymentMessage('other', state), /Checking/);
});
it('shows readable, certain refusals for missing receipt and failed fee lookup', () => {
  assert.match(completeErrorResult({ status: 409, code: 'RECEIPT_REQUIRED' }).message, /Attach the proof/);
  assert.equal(completeErrorResult({ status: 409, code: 'RECEIPT_REQUIRED' }).unknown, false);
  assert.equal(completeErrorResult({ status: 503, code: 'SERVICE_FEE_UNAVAILABLE' }).unknown, false);
});

import { Errors } from 'ccms-shared';

export const SERVICE_HAS_NO_FEE = 'This service has no fee, so proof of payment cannot be attached.';

/**
 * S8-58 (D-AC-7): proof of payment is accepted only for a service that charges a fee. The answer comes from Core, never from the
 * request. An older Core that does not send the field keeps today's behaviour (allowed); a Core that cannot be reached is a 503.
 */
export async function serviceHasFee(core, serviceId, asOf) {
  let data;
  try {
    data = await core.standardAsOf(serviceId, asOf);
  } catch {
    throw Errors.unavailable('Cannot check whether this service has a fee. Please try again.', 'SERVICE_FEE_UNAVAILABLE');
  }
  if (data?.has_fee !== undefined && typeof data.has_fee !== 'boolean') throw Errors.unavailable('Cannot check whether this service has a fee. Please try again.', 'SERVICE_FEE_UNAVAILABLE');
  return data?.has_fee;
}

export async function assertServiceHasFee(core, serviceId, asOf) {
  if (await serviceHasFee(core, serviceId, asOf) === false) throw Errors.conflict(SERVICE_HAS_NO_FEE, 'SERVICE_HAS_NO_FEE');
}

export const RECEIPT_REQUIRED = 'Attach the proof of payment before completing this transaction.';

/** Caller holds the transaction row lock, shared with receipt deletion and upload reservation. */
export async function assertCompletionReceipt(manager, transactionId, hasFee) {
  if (hasFee !== true) return;
  const [receipt] = await manager.query("SELECT attachment_id FROM transaction_receipts WHERE transaction_id = $1 AND status = 'ACTIVE'", [transactionId]);
  if (!receipt) throw Errors.conflict(RECEIPT_REQUIRED, 'RECEIPT_REQUIRED');
}

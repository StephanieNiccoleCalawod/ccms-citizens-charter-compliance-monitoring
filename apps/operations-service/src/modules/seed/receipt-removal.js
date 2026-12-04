/** Durable two-phase removal: hide only proven seed receipts, purge objects, then let the writer delete transactions.
 * A failed purge leaves transactions intact and DELETED receipts inaccessible; repeating the authorized removal retries it.
 */
export async function prepareReceiptRemoval(ds, { onlyRun, storage, lock }) {
  const rows = await ds.transaction(async (m) => {
    await m.query('SELECT pg_advisory_xact_lock($1,$2)', lock);
    const unknown = await m.query(`SELECT r.attachment_id FROM transaction_receipts r
      JOIN seeded_transactions t USING(transaction_id) LEFT JOIN seeded_receipts s USING(attachment_id)
      WHERE t.removed_at IS NULL AND ($1::uuid IS NULL OR t.run_id=$1) AND s.attachment_id IS NULL LIMIT 1`, [onlyRun]);
    if (unknown.length) throw new Error('An unowned receipt is attached to a seeded transaction; stop for review');
    const owned = await m.query(`SELECT s.* FROM seeded_receipts s JOIN seeded_transactions t USING(transaction_id)
      WHERE t.removed_at IS NULL AND ($1::uuid IS NULL OR t.run_id=$1) ORDER BY s.attachment_id FOR UPDATE OF s`, [onlyRun]);
    if (!owned.length) return [];
    if (!storage || storage.kind === 'none') throw new Error('Receipt storage must be connected before seed removal');
    await m.query('SELECT transaction_id FROM transactions WHERE transaction_id=ANY($1::uuid[]) ORDER BY transaction_id FOR UPDATE', [owned.map((r) => r.transaction_id)]);
    const ids = owned.map((r) => r.attachment_id);
    await m.query(`UPDATE transaction_receipts SET status='DELETED', deleted_at=coalesce(deleted_at,now()),
      or_number=NULL,amount=NULL,receipt_date=NULL WHERE attachment_id=ANY($1::uuid[])`, [ids]);
    await m.query('UPDATE seeded_receipts SET removed_at=coalesce(removed_at,now()) WHERE attachment_id=ANY($1::uuid[])', [ids]);
    return owned;
  });
  for (const row of rows) {
    if (row.storage_purged_at) continue;
    await storage.delete(row.storage_key); // failure stops before any transaction deletion; provenance remains retryable
    await ds.query('UPDATE seeded_receipts SET storage_purged_at=now() WHERE attachment_id=$1', [row.attachment_id]);
    await ds.query('UPDATE transaction_receipts SET storage_purged_at=now() WHERE attachment_id=$1', [row.attachment_id]);
  }
}

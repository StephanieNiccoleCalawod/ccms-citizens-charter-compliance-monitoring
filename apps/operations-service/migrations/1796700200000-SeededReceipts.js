import { assertTablesEmptyBeforeDrop } from 'ccms-shared';

export class SeededReceipts1796700200000 {
  name = 'SeededReceipts1796700200000';
  async up(runner) {
    await runner.query('ALTER TABLE seed_runs DROP CONSTRAINT seed_runs_mode_ck');
    await runner.query("ALTER TABLE seed_runs ADD CONSTRAINT seed_runs_mode_ck CHECK (mode IN ('IMPORT','APPEND','REMOVE','REMOVE_RUN','RECEIPTS'))");
    // Provenance survives receipt/transaction removal so failed object purges remain retryable.
    await runner.query(`CREATE TABLE seeded_receipts (
      attachment_id uuid PRIMARY KEY, transaction_id uuid NOT NULL, run_id uuid NOT NULL REFERENCES seed_runs(run_id),
      storage_key varchar(200) NOT NULL UNIQUE, created_at timestamptz NOT NULL DEFAULT now(),
      removed_at timestamptz, storage_purged_at timestamptz)`);
    await runner.query('CREATE INDEX seeded_receipts_transaction_idx ON seeded_receipts(transaction_id)');
    await runner.query('CREATE INDEX seeded_receipts_run_idx ON seeded_receipts(run_id)');
  }
  async down(runner) {
    await assertTablesEmptyBeforeDrop(runner, this.name, ['seeded_receipts']);
    const [r] = await runner.query("SELECT count(*)::int AS n FROM seed_runs WHERE mode='RECEIPTS'");
    if (r.n) throw new Error('Receipt seed history must be retained');
    await runner.query('DROP TABLE seeded_receipts');
    await runner.query('ALTER TABLE seed_runs DROP CONSTRAINT seed_runs_mode_ck');
    await runner.query("ALTER TABLE seed_runs ADD CONSTRAINT seed_runs_mode_ck CHECK (mode IN ('IMPORT','APPEND','REMOVE','REMOVE_RUN'))");
  }
}

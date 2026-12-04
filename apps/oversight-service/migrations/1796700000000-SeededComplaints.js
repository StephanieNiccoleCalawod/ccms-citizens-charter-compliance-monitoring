import { assertTablesEmptyBeforeDrop } from 'ccms-shared';

export const SEEDED_COMPLAINT_CONSTRAINTS = [
  ['seeded_complaints_complaint_fk', 'FOREIGN KEY (complaint_id) REFERENCES complaints(complaint_id)'],
  ['seeded_complaints_run_fk', 'FOREIGN KEY (run_id) REFERENCES seed_enrichment_runs(run_id)'],
];
export class SeededComplaints1796700000000 {
  name = 'SeededComplaints1796700000000';
  async up(runner) {
    await runner.query(`CREATE TABLE seed_enrichment_runs (
      run_id uuid PRIMARY KEY, source_run_id uuid NOT NULL, operator_id uuid NOT NULL,
      kind varchar(20) NOT NULL, plan_digest varchar(64) NOT NULL, counts jsonb NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(), removed_at timestamptz)`);
    await runner.query(`CREATE TABLE seeded_complaints (
      complaint_id uuid PRIMARY KEY, run_id uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now())`);
    for (const [name, def] of SEEDED_COMPLAINT_CONSTRAINTS) await runner.query(`ALTER TABLE seeded_complaints ADD CONSTRAINT ${name} ${def}`);
    await runner.query('CREATE INDEX seeded_complaints_run_idx ON seeded_complaints(run_id)');
    // Owner-only seed tooling. Runtime roles retain their existing privileges on complaints.
    await runner.query('REVOKE ALL ON seeded_complaints, seed_enrichment_runs FROM PUBLIC, ccms_logs_writer, ccms_oversight_app');
  }
  async down(runner) {
    await assertTablesEmptyBeforeDrop(runner, this.name, ['seeded_complaints', 'seed_enrichment_runs']);
    await runner.query('DROP TABLE seeded_complaints; DROP TABLE seed_enrichment_runs');
  }
}

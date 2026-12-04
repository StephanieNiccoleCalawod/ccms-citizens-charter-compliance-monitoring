export const SEED_MODES = "CHECK (mode IN ('IMPORT', 'APPEND', 'REMOVE', 'REMOVE_RUN'))";
export class Tt1SeedAppend1796700000000 {
  name = 'Tt1SeedAppend1796700000000';
  async up(runner) {
    await runner.query('ALTER TABLE seed_runs ADD COLUMN target_run_id uuid REFERENCES seed_runs(run_id)');
    await runner.query('ALTER TABLE seed_runs DROP CONSTRAINT seed_runs_mode_ck');
    await runner.query(`ALTER TABLE seed_runs ADD CONSTRAINT seed_runs_mode_ck ${SEED_MODES}`);
  }
  async down(runner) {
    const [{ n }] = await runner.query("SELECT count(*)::int AS n FROM seed_runs WHERE mode IN ('APPEND', 'REMOVE_RUN') OR target_run_id IS NOT NULL");
    if (n) throw new Error('Append/removal history exists; refusing to discard provenance');
    await runner.query('ALTER TABLE seed_runs DROP COLUMN target_run_id');
    await runner.query('ALTER TABLE seed_runs DROP CONSTRAINT seed_runs_mode_ck');
    await runner.query("ALTER TABLE seed_runs ADD CONSTRAINT seed_runs_mode_ck CHECK (mode IN ('IMPORT', 'REMOVE'))");
  }
}

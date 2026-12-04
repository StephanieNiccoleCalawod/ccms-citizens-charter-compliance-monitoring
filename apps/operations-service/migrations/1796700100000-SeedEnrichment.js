import { assertTablesEmptyBeforeDrop } from 'ccms-shared';

export class SeedEnrichment1796700100000 {
  name = 'SeedEnrichment1796700100000';
  async up(runner) {
    await runner.query(`CREATE TABLE seed_enrichment_runs (
      run_id uuid PRIMARY KEY, source_run_id uuid NOT NULL REFERENCES seed_runs(run_id), operator_id uuid NOT NULL,
      kind varchar(20) NOT NULL, plan_digest varchar(64) NOT NULL, counts jsonb NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(), removed_at timestamptz)`);
    await runner.query(`CREATE TABLE seeded_ratings (
      rating_id uuid PRIMARY KEY REFERENCES service_ratings(rating_id), run_id uuid NOT NULL REFERENCES seed_enrichment_runs(run_id),
      created_at timestamptz NOT NULL DEFAULT now())`);
    await runner.query('CREATE INDEX seeded_ratings_run_idx ON seeded_ratings(run_id)');
  }
  async down(runner) {
    await assertTablesEmptyBeforeDrop(runner, this.name, ['seeded_ratings', 'seed_enrichment_runs']);
    await runner.query('DROP TABLE seeded_ratings; DROP TABLE seed_enrichment_runs');
  }
}

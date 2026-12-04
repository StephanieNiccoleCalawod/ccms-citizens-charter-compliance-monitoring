import { assertColumnsEmptyBeforeDrop } from 'ccms-shared';

// personal_reports gains a `kind` discriminator so the Office Staff Transaction Report (kind 'transaction') can
// share this table with Report by Person (kind 'person', the default, preserving every existing row) without
// colliding on the per-period uniqueness: the two partial unique indexes are rewritten to include kind.
export class PersonalReportsKind1796400000000 {
  name = 'PersonalReportsKind1796400000000';

  async up(runner) {
    await runner.query("ALTER TABLE personal_reports ADD COLUMN IF NOT EXISTS kind character varying(20) NOT NULL DEFAULT 'person'");
    await runner.query('ALTER TABLE personal_reports DROP CONSTRAINT IF EXISTS personal_reports_values_ck');
    await runner.query(`ALTER TABLE personal_reports ADD CONSTRAINT personal_reports_values_ck
      CHECK (status IN ('DRAFT', 'PUBLISHED') AND kind IN ('person', 'transaction') AND period_from <= period_to AND ((status = 'DRAFT') = (published_at IS NULL)))`);
    await runner.query('DROP INDEX IF EXISTS personal_reports_one_draft_uq');
    await runner.query('DROP INDEX IF EXISTS personal_reports_one_published_uq');
    await runner.query("CREATE UNIQUE INDEX IF NOT EXISTS personal_reports_one_draft_uq ON personal_reports (person_id, kind, period_from, period_to) WHERE status = 'DRAFT'");
    await runner.query("CREATE UNIQUE INDEX IF NOT EXISTS personal_reports_one_published_uq ON personal_reports (person_id, kind, period_from, period_to) WHERE status = 'PUBLISHED'");
  }

  async down(runner) {
    await runner.query('DROP INDEX IF EXISTS personal_reports_one_draft_uq');
    await runner.query('DROP INDEX IF EXISTS personal_reports_one_published_uq');
    await runner.query("CREATE UNIQUE INDEX IF NOT EXISTS personal_reports_one_draft_uq ON personal_reports (person_id, period_from, period_to) WHERE status = 'DRAFT'");
    await runner.query("CREATE UNIQUE INDEX IF NOT EXISTS personal_reports_one_published_uq ON personal_reports (person_id, period_from, period_to) WHERE status = 'PUBLISHED'");
    await runner.query('ALTER TABLE personal_reports DROP CONSTRAINT IF EXISTS personal_reports_values_ck');
    await runner.query(`ALTER TABLE personal_reports ADD CONSTRAINT personal_reports_values_ck
      CHECK (status IN ('DRAFT', 'PUBLISHED') AND period_from <= period_to AND ((status = 'DRAFT') = (published_at IS NULL)))`);
    await assertColumnsEmptyBeforeDrop(runner, this.name, 'personal_reports', ['kind']);
    await runner.query('ALTER TABLE personal_reports DROP COLUMN IF EXISTS kind');
  }
}

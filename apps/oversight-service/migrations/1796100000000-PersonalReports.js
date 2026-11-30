import { assertTablesEmptyBeforeDrop } from 'ccms-shared';

// Personal report drafts owned by Office Staff. This is independent of the official reports table: a staff member
// can prepare and upload only their own snapshot, never a report for the whole office.
export class PersonalReports1796100000000 {
  name = 'PersonalReports1796100000000';

  async up(runner) {
    await runner.query(`CREATE TABLE IF NOT EXISTS personal_reports (
      report_id uuid NOT NULL,
      office_id uuid NOT NULL,
      person_id uuid NOT NULL,
      person_name character varying(200),
      period_from date NOT NULL,
      period_to date NOT NULL,
      status character varying(12) NOT NULL,
      figures jsonb NOT NULL,
      generated_at timestamp with time zone NOT NULL DEFAULT now(),
      published_at timestamp with time zone,
      CONSTRAINT personal_reports_pkey PRIMARY KEY (report_id)
    )`);
    await runner.query(`DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'personal_reports_values_ck') THEN
        ALTER TABLE personal_reports ADD CONSTRAINT personal_reports_values_ck
          CHECK (status IN ('DRAFT', 'PUBLISHED') AND period_from <= period_to AND ((status = 'DRAFT') = (published_at IS NULL)));
      END IF;
    END $$`);
    await runner.query("CREATE UNIQUE INDEX IF NOT EXISTS personal_reports_one_draft_uq ON personal_reports (person_id, period_from, period_to) WHERE status = 'DRAFT'");
    await runner.query("CREATE UNIQUE INDEX IF NOT EXISTS personal_reports_one_published_uq ON personal_reports (person_id, period_from, period_to) WHERE status = 'PUBLISHED'");
    await runner.query('CREATE INDEX IF NOT EXISTS personal_reports_person_period_idx ON personal_reports (person_id, period_from DESC)');
    await runner.query('GRANT SELECT, INSERT, UPDATE ON personal_reports TO ccms_logs_writer');
    await runner.query('GRANT SELECT ON personal_reports TO ccms_oversight_app');
  }

  async down(runner) {
    await assertTablesEmptyBeforeDrop(runner, this.name, ['personal_reports']);
    await runner.query('DROP TABLE IF EXISTS personal_reports');
  }
}

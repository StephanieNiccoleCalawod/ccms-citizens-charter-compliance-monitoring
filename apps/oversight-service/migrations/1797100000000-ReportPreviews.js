import { assertTablesEmptyBeforeDrop } from 'ccms-shared';

export class ReportPreviews1797100000000 {
  name = 'ReportPreviews1797100000000';

  async up(runner) {
    await runner.query(`CREATE TABLE IF NOT EXISTS report_previews (
      token_hash varchar(64) PRIMARY KEY,
      actor_id uuid NOT NULL,
      report jsonb NOT NULL,
      expires_at timestamptz NOT NULL
    )`);
    await runner.query('CREATE INDEX IF NOT EXISTS report_previews_expires_idx ON report_previews (expires_at)');
    await runner.query('REVOKE ALL ON report_previews FROM PUBLIC');
    await runner.query('GRANT SELECT, INSERT, DELETE ON report_previews TO ccms_logs_writer');
  }

  async down(runner) {
    await assertTablesEmptyBeforeDrop(runner, this.name, ['report_previews']);
    await runner.query('DROP TABLE IF EXISTS report_previews');
  }
}

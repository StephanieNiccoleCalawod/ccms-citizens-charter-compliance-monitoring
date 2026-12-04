import { assertTablesEmptyBeforeDrop } from 'ccms-shared';

// The Office Staff submission window: Opens-at/Closes-at per office, during which a staff member may publish their
// own Transaction Report (never Report by Person, which has no window). Super Admin may set any office's window;
// an Office Head only their own (enforced in submission-window.js, not here). version guards two concurrent saves.
export class SubmissionWindows1796200000000 {
  name = 'SubmissionWindows1796200000000';

  async up(runner) {
    await runner.query(`CREATE TABLE IF NOT EXISTS submission_windows (
      office_id uuid NOT NULL,
      opens_at timestamp with time zone,
      closes_at timestamp with time zone,
      version integer NOT NULL DEFAULT 1,
      updated_by uuid,
      updated_at timestamp with time zone NOT NULL DEFAULT now(),
      CONSTRAINT submission_windows_pkey PRIMARY KEY (office_id)
    )`);
    await runner.query(`DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'submission_windows_window_ck') THEN
        ALTER TABLE submission_windows ADD CONSTRAINT submission_windows_window_ck
          CHECK (opens_at IS NULL OR closes_at IS NULL OR opens_at < closes_at);
      END IF;
    END $$`);
    await runner.query('GRANT SELECT, INSERT, UPDATE ON submission_windows TO ccms_logs_writer');
    await runner.query('GRANT SELECT ON submission_windows TO ccms_oversight_app');
  }

  async down(runner) {
    await assertTablesEmptyBeforeDrop(runner, this.name, ['submission_windows']);
    await runner.query('DROP TABLE IF EXISTS submission_windows');
  }
}

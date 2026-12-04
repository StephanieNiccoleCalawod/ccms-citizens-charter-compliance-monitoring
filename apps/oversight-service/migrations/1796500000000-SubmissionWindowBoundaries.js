// A submission window is either absent (no row) or has both boundaries. Keep a legacy all-null row valid so
// deployments that saw the first window migration do not lose data; the API no longer creates one and treats it
// exactly like no row. A one-sided row can never represent a schedule.
const CURRENT_CHECK = "CHECK ((opens_at IS NULL AND closes_at IS NULL) OR (opens_at IS NOT NULL AND closes_at IS NOT NULL AND opens_at < closes_at))";
const PRIOR_CHECK = 'CHECK (opens_at IS NULL OR closes_at IS NULL OR opens_at < closes_at)';

export class SubmissionWindowBoundaries1796500000000 {
  name = 'SubmissionWindowBoundaries1796500000000';

  async up(runner) {
    await runner.query('ALTER TABLE submission_windows DROP CONSTRAINT IF EXISTS submission_windows_window_ck');
    await runner.query(`ALTER TABLE submission_windows ADD CONSTRAINT submission_windows_window_ck ${CURRENT_CHECK}`);
  }

  async down(runner) {
    await runner.query('ALTER TABLE submission_windows DROP CONSTRAINT IF EXISTS submission_windows_window_ck');
    await runner.query(`ALTER TABLE submission_windows ADD CONSTRAINT submission_windows_window_ck ${PRIOR_CHECK}`);
  }
}

import { assertColumnsEmptyBeforeDrop } from 'ccms-shared';

// A Super Admin's saved report is their own private copy, never the office's official record. `owner_id` marks it:
//   owner_id IS NULL      the office's official line: Office Head drafts, published and superseded versions.
//   owner_id = <account>  a Super Admin's private copy (always DRAFT): only that Super Admin lists, opens, downloads
//                         or deletes it; no one publishes or corrects it; it never takes the office's draft slot or a
//                         version number, and a published report for the same period does not block it.
// Whole Office drafts (office_id NULL) could only ever have been made by a Super Admin, so they become that admin's
// private copy. A named-office draft keeps its current owner-less meaning (the Office Head can still publish it).
const NIL_UUID = '00000000-0000-0000-0000-000000000000';

export const REPORT_PRIVATE_COPY_CHECK = 'CHECK (owner_id IS NULL OR (status = \'DRAFT\' AND supersedes_report_id IS NULL))';

export const REPORT_INDEX_SQL = [
  'DROP INDEX IF EXISTS reports_one_draft_uq',
  'DROP INDEX IF EXISTS reports_version_uq',
  'DROP INDEX IF EXISTS reports_one_private_copy_uq',
  `CREATE UNIQUE INDEX IF NOT EXISTS reports_one_draft_uq ON reports (COALESCE(office_id, '${NIL_UUID}'), COALESCE(service_id, '${NIL_UUID}'), period_type, period_from, period_to) WHERE status = 'DRAFT' AND owner_id IS NULL`,
  `CREATE UNIQUE INDEX IF NOT EXISTS reports_version_uq ON reports (COALESCE(office_id, '${NIL_UUID}'), COALESCE(service_id, '${NIL_UUID}'), period_type, period_from, period_to, version) WHERE owner_id IS NULL`,
  `CREATE UNIQUE INDEX IF NOT EXISTS reports_one_private_copy_uq ON reports (owner_id, COALESCE(office_id, '${NIL_UUID}'), COALESCE(service_id, '${NIL_UUID}'), period_type, period_from, period_to) WHERE owner_id IS NOT NULL`,
];

export class ReportsPrivateCopies1796800000000 {
  name = 'ReportsPrivateCopies1796800000000';

  async up(runner) {
    await runner.query('ALTER TABLE reports ADD COLUMN IF NOT EXISTS owner_id uuid');
    await runner.query("UPDATE reports SET owner_id = generated_by WHERE office_id IS NULL AND status = 'DRAFT' AND owner_id IS NULL");
    await runner.query('ALTER TABLE reports DROP CONSTRAINT IF EXISTS reports_private_copy_ck');
    await runner.query(`ALTER TABLE reports ADD CONSTRAINT reports_private_copy_ck ${REPORT_PRIVATE_COPY_CHECK}`);
    for (const sql of REPORT_INDEX_SQL) await runner.query(sql);
    await runner.query('CREATE INDEX IF NOT EXISTS reports_owner_idx ON reports (owner_id) WHERE owner_id IS NOT NULL');
  }

  async down(runner) {
    // Two private copies of the same office and period (or a copy beside the office draft) cannot fit the old
    // one-draft index, so the column must be empty before it can go.
    await assertColumnsEmptyBeforeDrop(runner, this.name, 'reports', ['owner_id']);
    await runner.query('DROP INDEX IF EXISTS reports_owner_idx');
    await runner.query('DROP INDEX IF EXISTS reports_one_private_copy_uq');
    await runner.query('DROP INDEX IF EXISTS reports_one_draft_uq');
    await runner.query('DROP INDEX IF EXISTS reports_version_uq');
    await runner.query(`CREATE UNIQUE INDEX IF NOT EXISTS reports_one_draft_uq ON reports (COALESCE(office_id, '${NIL_UUID}'), COALESCE(service_id, '${NIL_UUID}'), period_type, period_from, period_to) WHERE status = 'DRAFT'`);
    await runner.query(`CREATE UNIQUE INDEX IF NOT EXISTS reports_version_uq ON reports (COALESCE(office_id, '${NIL_UUID}'), COALESCE(service_id, '${NIL_UUID}'), period_type, period_from, period_to, version)`);
    await runner.query('ALTER TABLE reports DROP CONSTRAINT IF EXISTS reports_private_copy_ck');
    await runner.query('ALTER TABLE reports DROP COLUMN IF EXISTS owner_id');
  }
}

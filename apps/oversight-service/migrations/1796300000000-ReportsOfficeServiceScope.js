// Office Report scoping: Super Admin may generate a "Whole Office" report (office_id null, every office combined)
// or a named office; an Office Head may narrow a named office to a "Whole Service" report (service_id null, every
// service in that office) or one named service. The three uniqueness indexes are rewritten to COALESCE both columns
// to a nil sentinel uuid, since PostgreSQL never treats two NULLs as equal in a unique index - without this, two
// "Whole Office" drafts for the same period could coexist.
const NIL_UUID = '00000000-0000-0000-0000-000000000000';

export class ReportsOfficeServiceScope1796300000000 {
  name = 'ReportsOfficeServiceScope1796300000000';

  async up(runner) {
    await runner.query('ALTER TABLE reports ALTER COLUMN office_id DROP NOT NULL');
    await runner.query('ALTER TABLE reports ADD COLUMN IF NOT EXISTS service_id uuid');
    await runner.query('ALTER TABLE reports ADD COLUMN IF NOT EXISTS service_name character varying(200)');
    await runner.query('DROP INDEX IF EXISTS reports_one_draft_uq');
    await runner.query('DROP INDEX IF EXISTS reports_one_published_uq');
    await runner.query('DROP INDEX IF EXISTS reports_version_uq');
    await runner.query(`CREATE UNIQUE INDEX IF NOT EXISTS reports_one_draft_uq ON reports (COALESCE(office_id, '${NIL_UUID}'), COALESCE(service_id, '${NIL_UUID}'), period_type, period_from, period_to) WHERE status = 'DRAFT'`);
    await runner.query(`CREATE UNIQUE INDEX IF NOT EXISTS reports_one_published_uq ON reports (COALESCE(office_id, '${NIL_UUID}'), COALESCE(service_id, '${NIL_UUID}'), period_type, period_from, period_to) WHERE status = 'PUBLISHED'`);
    await runner.query(`CREATE UNIQUE INDEX IF NOT EXISTS reports_version_uq ON reports (COALESCE(office_id, '${NIL_UUID}'), COALESCE(service_id, '${NIL_UUID}'), period_type, period_from, period_to, version)`);
  }

  async down(runner) {
    const [{ count }] = await runner.query('SELECT count(*)::int AS count FROM reports WHERE office_id IS NULL OR service_id IS NOT NULL');
    if (count > 0 && !(process.env.CCMS_ALLOW_DATA_LOSS ?? '').split(',').map((v) => v.trim()).includes('ReportsOfficeServiceScope1796300000000')) {
      throw new Error(`Reverting ReportsOfficeServiceScope1796300000000 would drop ${count} Whole Office/named-service report row(s). Back up first; explicit CCMS_ALLOW_DATA_LOSS=ReportsOfficeServiceScope1796300000000 is required.`);
    }
    await runner.query('DROP INDEX IF EXISTS reports_one_draft_uq');
    await runner.query('DROP INDEX IF EXISTS reports_one_published_uq');
    await runner.query('DROP INDEX IF EXISTS reports_version_uq');
    await runner.query('CREATE UNIQUE INDEX IF NOT EXISTS reports_one_draft_uq ON reports (office_id, period_type, period_from, period_to) WHERE status = \'DRAFT\'');
    await runner.query('CREATE UNIQUE INDEX IF NOT EXISTS reports_one_published_uq ON reports (office_id, period_type, period_from, period_to) WHERE status = \'PUBLISHED\'');
    await runner.query('CREATE UNIQUE INDEX IF NOT EXISTS reports_version_uq ON reports (office_id, period_type, period_from, period_to, version)');
    await runner.query('ALTER TABLE reports DROP COLUMN IF EXISTS service_id');
    await runner.query('ALTER TABLE reports DROP COLUMN IF EXISTS service_name');
    await runner.query('ALTER TABLE reports ALTER COLUMN office_id SET NOT NULL');
  }
}

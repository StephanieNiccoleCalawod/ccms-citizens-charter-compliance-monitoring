export class J9bSmsReconciliation1796457600000 {
  name = 'J9bSmsReconciliation1796457600000';

  async up(runner) {
    await runner.query("SET LOCAL lock_timeout = '3s'");
    await runner.query('ALTER TABLE term_dates ADD COLUMN IF NOT EXISTS archived_at timestamptz');
    await runner.query('ALTER TABLE sync_log ADD COLUMN IF NOT EXISTS calendar_scope text');
    await runner.query('ALTER TABLE term_dates DROP CONSTRAINT IF EXISTS term_dates_no_overlap');
    await runner.query(`ALTER TABLE term_dates ADD CONSTRAINT term_dates_no_overlap
      EXCLUDE USING gist (daterange(start_date,end_date,'[]') WITH &&)
      WHERE (archived_at IS NULL) DEFERRABLE INITIALLY IMMEDIATE`);
    await runner.query(`CREATE TABLE sms_catalogue_state (
      id integer PRIMARY KEY CHECK(id=1), revision bigint NOT NULL CHECK(revision>=0),
      watermark timestamptz NOT NULL, payload_hash text NOT NULL CHECK(length(payload_hash)=64),
      operation_id uuid NOT NULL UNIQUE, source_ref text NOT NULL, catalogue_payload jsonb NOT NULL CHECK(jsonb_typeof(catalogue_payload)='object'), recorded_at timestamptz NOT NULL DEFAULT now())`);
    await runner.query(`CREATE TABLE sms_term_authority (
      term_code text PRIMARY KEY, term_id uuid NOT NULL UNIQUE REFERENCES term_dates(term_id) ON DELETE CASCADE,
      revision bigint NOT NULL CHECK(revision>=0), watermark timestamptz NOT NULL,
      status text NOT NULL CHECK(status IN ('UPCOMING','ACTIVE','CLOSED','ARCHIVED')),
      start_date date NOT NULL, end_date date NOT NULL CHECK(end_date>start_date),
      operation_id uuid NOT NULL, recorded_at timestamptz NOT NULL DEFAULT now())`);
    await runner.query(`CREATE TABLE sms_term_reconciliation_history (
      operation_id uuid NOT NULL, term_id uuid NOT NULL REFERENCES term_dates(term_id),
      before_image jsonb NOT NULL CHECK(jsonb_typeof(before_image)='object'),
      disposition text NOT NULL CHECK(disposition IN ('MODIFIED','REMOVED','RETIRED','RESTORED')),
      revision bigint NOT NULL CHECK(revision>=0), watermark timestamptz NOT NULL,
      deleted_at timestamptz, recorded_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY(operation_id,term_id), CHECK(disposition<>'REMOVED' OR deleted_at IS NOT NULL))`);
    await runner.query(`CREATE TABLE sms_term_removal_markers (
      term_code text PRIMARY KEY, term_id uuid REFERENCES term_dates(term_id),
      deleted_at timestamptz NOT NULL, revision bigint NOT NULL CHECK(revision>=0),
      watermark timestamptz NOT NULL, operation_id uuid NOT NULL,
      recorded_at timestamptz NOT NULL DEFAULT now())`);
  }

  async down(runner) {
    const [row] = await runner.query(`SELECT
      (SELECT count(*) FROM sms_term_reconciliation_history)+
      (SELECT count(*) FROM sms_term_removal_markers)+
      (SELECT count(*) FROM sms_term_authority)+
      (SELECT count(*) FROM sms_catalogue_state)+
      (SELECT count(*) FROM term_dates WHERE archived_at IS NOT NULL) AS n`);
    if (Number(row.n)) throw new Error('J9 rollback refused: retain authority, archives and before-images; use reviewed data recovery');
    await runner.query('DROP TABLE sms_term_removal_markers,sms_term_reconciliation_history,sms_term_authority,sms_catalogue_state');
    await runner.query('ALTER TABLE term_dates DROP CONSTRAINT term_dates_no_overlap');
    await runner.query("ALTER TABLE term_dates ADD CONSTRAINT term_dates_no_overlap EXCLUDE USING gist (daterange(start_date,end_date,'[]') WITH &&)");
    await runner.query('ALTER TABLE term_dates DROP COLUMN archived_at');
    await runner.query('ALTER TABLE sync_log DROP COLUMN calendar_scope');
  }
}

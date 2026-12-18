import { assertTablesEmptyBeforeDrop } from 'ccms-shared';

// REV-06 email for every notification (Oversight half): the record of each notice email, one row per recipient and notice key, so a notice is
// emailed once. status: PENDING (to send or retry), SENT, FAILED (given up; see last_error_code), SKIPPED_OFF (the person switched this type off),
// NO_EMAIL (no address on the account, or no longer eligible; last_error_code says which). The subject and text are written when the row is
// queued, so every attempt sends the same bytes under one idempotency key. The recipient address is NEVER stored: it is asked of Identity at
// send time. Keep identical to the NoticeEmail entity, noticeEmailRules()/noticeEmailGrants() in src/lib/after-sync.js.
// Held: registered, so a manual `migrate:run` applies it. Do not run it without the PM's go, a backup and a rehearsal on a copy.
export const NOTICE_EMAILS_SQL = [
  `CREATE TABLE IF NOT EXISTS notice_emails (
    notice_email_id uuid NOT NULL,
    recipient_account_id uuid NOT NULL,
    notice_key varchar(200) NOT NULL,
    notice_type varchar(40) NOT NULL,
    office_id uuid,
    status varchar(20) NOT NULL,
    subject varchar(200) NOT NULL,
    body text NOT NULL,
    idempotency_key varchar(100) NOT NULL,
    attempts integer NOT NULL DEFAULT 0,
    next_retry_at timestamptz NOT NULL DEFAULT now(),
    first_attempt_at timestamptz,
    last_attempt_at timestamptz,
    last_error_code varchar(40),
    provider_message_id varchar(200),
    sent_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT notice_emails_pkey PRIMARY KEY (notice_email_id),
    CONSTRAINT notice_emails_recipient_key_uq UNIQUE (recipient_account_id, notice_key),
    CONSTRAINT notice_emails_idempotency_uq UNIQUE (idempotency_key),
    CONSTRAINT notice_emails_values_ck CHECK (status IN ('PENDING', 'SENT', 'FAILED', 'SKIPPED_OFF', 'NO_EMAIL') AND attempts >= 0)
  )`,
  "CREATE INDEX IF NOT EXISTS notice_emails_due_idx ON notice_emails (next_retry_at) WHERE status = 'PENDING'",
  'GRANT SELECT, INSERT, UPDATE ON notice_emails TO ccms_logs_writer',
  'GRANT SELECT ON notice_emails TO ccms_oversight_app',
];

export class NoticeEmails1797600000000 {
  name = 'NoticeEmails1797600000000';

  async up(runner) {
    for (const sql of NOTICE_EMAILS_SQL) await runner.query(sql);
  }

  async down(runner) {
    // Dropping the table forgets which notices were already emailed (a later sweep could email recent ones again): back up first.
    await assertTablesEmptyBeforeDrop(runner, this.name, ['notice_emails']);
    await runner.query('DROP TABLE IF EXISTS notice_emails');
  }
}

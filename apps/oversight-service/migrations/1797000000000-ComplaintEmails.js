import { assertTablesEmptyBeforeDrop } from 'ccms-shared';

// DEF-10 E: the complaint email queue (received, acknowledged, resolved). One row per complaint and kind; the idempotency key is
// stable for every attempt, so a retry never sends a second copy (Resend, ccms-shared/idempotent-mail). The subject and text are
// written when the row is queued, so every attempt sends the same bytes. The recipient is never copied here: it is read from the
// complaint at send time. Keep identical to complaintRules()/complaintGrants() in src/lib/after-sync.js and the ComplaintEmail entity.
export const COMPLAINT_EMAILS_SQL = [
  `CREATE TABLE IF NOT EXISTS complaint_emails (
    email_id uuid NOT NULL,
    complaint_id uuid NOT NULL,
    kind varchar(20) NOT NULL,
    status varchar(20) NOT NULL,
    subject varchar(200) NOT NULL,
    body text NOT NULL,
    idempotency_key varchar(100) NOT NULL,
    attempts integer NOT NULL DEFAULT 0,
    next_attempt_at timestamptz NOT NULL DEFAULT now(),
    first_attempt_at timestamptz,
    last_error varchar(40),
    provider_message_id varchar(200),
    sent_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT complaint_emails_pkey PRIMARY KEY (email_id),
    CONSTRAINT complaint_emails_complaint_kind_uq UNIQUE (complaint_id, kind),
    CONSTRAINT complaint_emails_key_uq UNIQUE (idempotency_key),
    CONSTRAINT complaint_emails_complaint_fk FOREIGN KEY (complaint_id) REFERENCES complaints(complaint_id) ON DELETE CASCADE,
    CONSTRAINT complaint_emails_values_ck CHECK (kind IN ('RECEIVED', 'ACKNOWLEDGED', 'RESOLVED') AND status IN ('PENDING', 'SENT', 'FAILED', 'NO_ADDRESS') AND attempts >= 0)
  )`,
  "CREATE INDEX IF NOT EXISTS complaint_emails_due_idx ON complaint_emails (next_attempt_at) WHERE status = 'PENDING'",
  'GRANT SELECT, INSERT, UPDATE ON complaint_emails TO ccms_logs_writer',
  'GRANT SELECT ON complaint_emails TO ccms_oversight_app',
];

export class ComplaintEmails1797000000000 {
  name = 'ComplaintEmails1797000000000';

  async up(runner) {
    for (const sql of COMPLAINT_EMAILS_SQL) await runner.query(sql);
  }

  async down(runner) {
    await assertTablesEmptyBeforeDrop(runner, this.name, ['complaint_emails']);
    await runner.query('DROP TABLE IF EXISTS complaint_emails');
  }
}

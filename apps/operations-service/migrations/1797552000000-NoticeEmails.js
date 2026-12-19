import { assertTablesEmptyBeforeDrop } from 'ccms-shared';

// The condition is shared by all recipients. Keep the counter after a clear, even
// when Identity was unavailable or nobody was eligible for that occurrence.
export const NOTICE_EMAIL_SQL = `
  CREATE TABLE IF NOT EXISTS notice_conditions (
    office_id uuid NOT NULL, condition_key text NOT NULL,
    occurrence integer NOT NULL DEFAULT 1, active boolean NOT NULL DEFAULT true,
    PRIMARY KEY (office_id, condition_key)
  );
  CREATE TABLE IF NOT EXISTS notice_emails (
    notice_email_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    recipient_account_id uuid NOT NULL, office_id uuid NOT NULL,
    transaction_id uuid, notice_key text NOT NULL,
    notice_type text NOT NULL CHECK (notice_type IN ('OVERDUE','TIME_80','HIGH_RISK','MANY_HIGH_RISK')),
    status text NOT NULL CHECK (status IN ('PENDING','SENT','FAILED','SKIPPED_OFF','NO_EMAIL')),
    subject text NOT NULL, body text NOT NULL,
    attempts integer NOT NULL DEFAULT 0, created_at timestamptz NOT NULL DEFAULT now(),
    sent_at timestamptz, first_attempt_at timestamptz, last_attempt_at timestamptz,
    next_retry_at timestamptz DEFAULT now(), last_error_code text, provider text,
    UNIQUE (recipient_account_id, notice_key)
  );
  CREATE INDEX IF NOT EXISTS notice_emails_due ON notice_emails (next_retry_at)
    WHERE status = 'PENDING';
`;

export class NoticeEmails1797552000000 {
  name = 'NoticeEmails1797552000000';
  async up(runner) { await runner.query(NOTICE_EMAIL_SQL); }
  async down(runner) {
    await assertTablesEmptyBeforeDrop(runner, this.name, ['notice_emails', 'notice_conditions']);
    await runner.query('DROP TABLE IF EXISTS notice_emails, notice_conditions');
  }
}

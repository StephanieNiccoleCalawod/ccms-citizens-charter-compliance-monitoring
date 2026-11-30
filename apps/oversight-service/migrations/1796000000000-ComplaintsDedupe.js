import { assertColumnsEmptyBeforeDrop, assertMigrationObjects } from 'ccms-shared';

// Global duplicate-request protection audit: a double-click, a slow-network resend, or two browser tabs filing the
// same complaint within the same short window must not create two rows (and, when an email was given, must not send
// a second confirmation). fileComplaint() computes a salted hash of the complaint's content, contact details and the
// filer's address, bucketed to a short time window, and stores it here; the unique partial index is the actual
// enforcement (DB-level, race-proof, the same pattern as queue_tickets_device_active_uq), not just the application's
// pre-check read.
export const COMPLAINTS_DEDUPE_COLUMN = 'ALTER TABLE complaints ADD COLUMN IF NOT EXISTS dedupe_key varchar(64)';
export const COMPLAINTS_DEDUPE_INDEX =
  'CREATE UNIQUE INDEX IF NOT EXISTS complaints_dedupe_uq ON complaints (dedupe_key) WHERE dedupe_key IS NOT NULL';

const EXPECTED = {
  'column:complaints.dedupe_key': 'character varying(64)',
  'index:complaints.complaints_dedupe_uq': 'CREATE UNIQUE INDEX complaints_dedupe_uq ON public.complaints USING btree (dedupe_key) WHERE (dedupe_key IS NOT NULL)',
};

export class ComplaintsDedupe1796000000000 {
  name = 'ComplaintsDedupe1796000000000';

  async up(runner) {
    await assertMigrationObjects(runner, EXPECTED);
    await runner.query(COMPLAINTS_DEDUPE_COLUMN);
    await runner.query(COMPLAINTS_DEDUPE_INDEX);
  }

  async down(runner) {
    await runner.query('DROP INDEX IF EXISTS complaints_dedupe_uq');
    await assertColumnsEmptyBeforeDrop(runner, this.name, 'complaints', ['dedupe_key']);
    await runner.query('ALTER TABLE complaints DROP COLUMN IF EXISTS dedupe_key');
  }
}

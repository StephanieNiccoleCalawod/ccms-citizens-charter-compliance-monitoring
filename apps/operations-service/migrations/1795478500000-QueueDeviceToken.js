import { assertColumnsEmptyBeforeDrop, assertMigrationObjects } from 'ccms-shared';

// Service-First Ticketing: one active ticket per anonymous browser token per office. Never the raw token - a
// sha256 hex digest, the same pattern already used for non-password lookup keys elsewhere (hashToken in
// identity-service). NULL for every staff-issued ticket (only the public route ever sets it).
// The partial unique index is the actual enforcement (DB-level, race-proof), exactly like the existing
// transactions_queue_ticket_uq (WHERE queue_ticket_id IS NOT NULL): one browser token may hold at most one
// WAITING/CALLED ticket per office per Manila day, but a different office or a different day is unaffected.
export const QUEUE_DEVICE_TOKEN_COLUMN = 'ALTER TABLE queue_tickets ADD COLUMN IF NOT EXISTS device_token_hash varchar(64)';
export const QUEUE_DEVICE_TOKEN_INDEX =
  'CREATE UNIQUE INDEX IF NOT EXISTS queue_tickets_device_active_uq ON queue_tickets (office_id, queue_date, device_token_hash) ' +
  "WHERE device_token_hash IS NOT NULL AND status IN ('WAITING', 'CALLED')";

const EXPECTED = {
  'column:queue_tickets.device_token_hash': 'character varying(64)',
  'index:queue_tickets.queue_tickets_device_active_uq':
    "CREATE UNIQUE INDEX queue_tickets_device_active_uq ON public.queue_tickets USING btree (office_id, queue_date, device_token_hash) WHERE ((device_token_hash IS NOT NULL) AND ((status)::text = ANY ((ARRAY['WAITING'::character varying, 'CALLED'::character varying])::text[])))",
};

export class QueueDeviceToken1795478500000 {
  name = 'QueueDeviceToken1795478500000';

  async up(runner) {
    await assertMigrationObjects(runner, EXPECTED);
    await runner.query(QUEUE_DEVICE_TOKEN_COLUMN);
    await runner.query(QUEUE_DEVICE_TOKEN_INDEX);
  }

  async down(runner) {
    await runner.query('DROP INDEX IF EXISTS queue_tickets_device_active_uq');
    await assertColumnsEmptyBeforeDrop(runner, this.name, 'queue_tickets', ['device_token_hash']);
    await runner.query('ALTER TABLE queue_tickets DROP COLUMN IF EXISTS device_token_hash');
  }
}

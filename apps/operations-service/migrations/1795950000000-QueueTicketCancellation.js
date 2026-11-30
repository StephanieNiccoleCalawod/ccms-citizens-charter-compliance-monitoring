import { assertColumnsEmptyBeforeDrop, assertMigrationObjects } from 'ccms-shared';
import { QUEUE_TICKETS_CHECK } from './1794900000000-Cc039QueueTickets.js';

// Client Ticket Cancellation & Staff Queue Ticket Removal:
// - Extends `queue_tickets.status` to include `'CANCELLED'` (never hard-deleted; preserves history, visit link,
//   selected services in `queue_ticket_services`, and any transaction link).
// - Adds cancellation metadata (`cancelled_at`, `cancelled_via` ('CLIENT'|'STAFF'), `cancelled_by`, `cancel_reason`).
// - Automatically releases the per-device-per-office active lock (`queue_tickets_device_active_uq` WHERE status IN ('WAITING','CALLED')).
// Keep identical to the QueueTicket entity and queueRules() in src/lib/after-sync.js.
export const QUEUE_CANCELLATION_COLUMNS = [
  'ALTER TABLE queue_tickets ADD COLUMN IF NOT EXISTS cancelled_at timestamptz',
  'ALTER TABLE queue_tickets ADD COLUMN IF NOT EXISTS cancelled_via varchar(6)',
  'ALTER TABLE queue_tickets ADD COLUMN IF NOT EXISTS cancelled_by uuid',
  'ALTER TABLE queue_tickets ADD COLUMN IF NOT EXISTS cancel_reason text',
];

export const QUEUE_TICKETS_WITH_CANCEL_CHECK = [
  'seq >= 1', 'queue_order >= 1', 'call_count >= 0', 'skip_count >= 0', 'version >= 1',
  "lane IN ('REGULAR', 'PRIORITY')",
  "issued_via IN ('PUBLIC', 'STAFF')",
  "status IN ('WAITING', 'CALLED', 'SERVED', 'CANCELLED')",
  "((issued_via = 'STAFF') = (issued_by IS NOT NULL))",
  "(status <> 'CALLED' OR called_at IS NOT NULL)",
  "((status = 'SERVED') = (transaction_id IS NOT NULL AND served_at IS NOT NULL))",
  "((status = 'CANCELLED' AND cancelled_at IS NOT NULL AND cancelled_via IN ('CLIENT', 'STAFF') AND ((cancelled_via = 'STAFF') = (cancelled_by IS NOT NULL)) AND cancel_reason IS NOT NULL AND char_length(btrim(cancel_reason)) BETWEEN 1 AND 500) OR (status <> 'CANCELLED' AND cancelled_at IS NULL AND cancelled_via IS NULL AND cancelled_by IS NULL AND cancel_reason IS NULL))",
].join(' AND ');

const EXPECTED = {
  'column:queue_tickets.cancelled_at': 'timestamp with time zone',
  'column:queue_tickets.cancelled_via': 'character varying(6)',
  'column:queue_tickets.cancelled_by': 'uuid',
  'column:queue_tickets.cancel_reason': 'text',
};

export class QueueTicketCancellation1795950000000 {
  name = 'QueueTicketCancellation1795950000000';

  async up(runner) {
    await assertMigrationObjects(runner, EXPECTED);
    for (const sql of QUEUE_CANCELLATION_COLUMNS) await runner.query(sql);
    await runner.query('ALTER TABLE queue_tickets DROP CONSTRAINT IF EXISTS queue_tickets_values_ck');
    await runner.query(`ALTER TABLE queue_tickets ADD CONSTRAINT queue_tickets_values_ck CHECK (${QUEUE_TICKETS_WITH_CANCEL_CHECK})`);
  }

  async down(runner) {
    await assertColumnsEmptyBeforeDrop(runner, this.name, 'queue_tickets', ['cancelled_at', 'cancelled_via', 'cancelled_by', 'cancel_reason']);
    await runner.query("DELETE FROM queue_ticket_services WHERE ticket_id IN (SELECT ticket_id FROM queue_tickets WHERE status = 'CANCELLED')");
    await runner.query("DELETE FROM queue_tickets WHERE status = 'CANCELLED'");
    await runner.query('ALTER TABLE queue_tickets DROP CONSTRAINT IF EXISTS queue_tickets_values_ck');
    await runner.query('ALTER TABLE queue_tickets DROP COLUMN IF EXISTS cancel_reason');
    await runner.query('ALTER TABLE queue_tickets DROP COLUMN IF EXISTS cancelled_by');
    await runner.query('ALTER TABLE queue_tickets DROP COLUMN IF EXISTS cancelled_via');
    await runner.query('ALTER TABLE queue_tickets DROP COLUMN IF EXISTS cancelled_at');
    await runner.query(`ALTER TABLE queue_tickets ADD CONSTRAINT queue_tickets_values_ck CHECK (${QUEUE_TICKETS_CHECK})`);
  }
}

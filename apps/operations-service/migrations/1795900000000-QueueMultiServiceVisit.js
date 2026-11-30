import { assertColumnsEmptyBeforeDrop, assertMigrationObjects, assertTablesEmptyBeforeDrop } from 'ccms-shared';

// Multi-Service Selection Management:
// - `queue_tickets.visit_id` links sibling office-specific tickets generated/updated in the same client visit.
// - `queue_ticket_services` stores the requested services per ticket with soft-removal (`removed_at`) so history is preserved.
// Keep identical to the QueueTicket / QueueTicketService entities and queueRules() in src/lib/after-sync.js.
export const QUEUE_VISIT_COLUMN = 'ALTER TABLE queue_tickets ADD COLUMN IF NOT EXISTS visit_id uuid';
export const QUEUE_VISIT_INDEXES = [
  'CREATE INDEX IF NOT EXISTS queue_tickets_visit_idx ON queue_tickets (visit_id) WHERE visit_id IS NOT NULL',
  'CREATE INDEX IF NOT EXISTS queue_tickets_device_date_idx ON queue_tickets (queue_date, device_token_hash) WHERE device_token_hash IS NOT NULL',
];

const TABLE_SQL = `
  CREATE TABLE queue_ticket_services (
    item_id uuid NOT NULL,
    ticket_id uuid NOT NULL,
    service_id uuid NOT NULL,
    service_name text NOT NULL,
    added_at timestamptz NOT NULL,
    removed_at timestamptz,
    CONSTRAINT queue_ticket_services_pkey PRIMARY KEY (item_id)
  );`;

export const QUEUE_SERVICE_CONSTRAINTS = [
  ['queue_ticket_services_ticket_fk', 'FOREIGN KEY (ticket_id) REFERENCES queue_tickets (ticket_id)'],
  ['queue_ticket_services_values_ck', 'CHECK (char_length(btrim(service_name)) > 0 AND (removed_at IS NULL OR removed_at >= added_at))'],
];

export const QUEUE_SERVICE_INDEXES = [
  'CREATE UNIQUE INDEX IF NOT EXISTS queue_ticket_services_active_uq ON queue_ticket_services (ticket_id, service_id) WHERE removed_at IS NULL',
  'CREATE INDEX IF NOT EXISTS queue_ticket_services_ticket_idx ON queue_ticket_services (ticket_id, added_at)',
];

const EXPECTED = {
  'column:queue_tickets.visit_id': 'uuid',
  'index:queue_tickets.queue_tickets_visit_idx':
    'CREATE INDEX queue_tickets_visit_idx ON public.queue_tickets USING btree (visit_id) WHERE (visit_id IS NOT NULL)',
  'index:queue_tickets.queue_tickets_device_date_idx':
    'CREATE INDEX queue_tickets_device_date_idx ON public.queue_tickets USING btree (queue_date, device_token_hash) WHERE (device_token_hash IS NOT NULL)',
};

export class QueueMultiServiceVisit1795900000000 {
  name = 'QueueMultiServiceVisit1795900000000';

  async up(runner) {
    const [{ present }] = await runner.query("SELECT to_regclass('public.queue_ticket_services') IS NOT NULL AS present");
    if (present) throw new Error('queue_ticket_services already exists outside the migration history. Review it and write a fix-up migration.');
    await assertMigrationObjects(runner, EXPECTED);
    await runner.query(QUEUE_VISIT_COLUMN);
    for (const sql of QUEUE_VISIT_INDEXES) await runner.query(sql);
    await runner.query(TABLE_SQL);
    for (const [name, definition] of QUEUE_SERVICE_CONSTRAINTS) {
      await runner.query(`ALTER TABLE queue_ticket_services ADD CONSTRAINT ${name} ${definition}`);
    }
    for (const sql of QUEUE_SERVICE_INDEXES) await runner.query(sql);
  }

  async down(runner) {
    await assertTablesEmptyBeforeDrop(runner, this.name, ['queue_ticket_services']);
    await assertColumnsEmptyBeforeDrop(runner, this.name, 'queue_tickets', ['visit_id']);
    await runner.query('DROP TABLE IF EXISTS queue_ticket_services');
    await runner.query('DROP INDEX IF EXISTS queue_tickets_device_date_idx');
    await runner.query('DROP INDEX IF EXISTS queue_tickets_visit_idx');
    await runner.query('ALTER TABLE queue_tickets DROP COLUMN IF EXISTS visit_id');
  }
}

import { assertTablesEmptyBeforeDrop, assertColumnsEmptyBeforeDrop } from 'ccms-shared';
import { Cc039QueueTickets1794900000000 } from './1794900000000-Cc039QueueTickets.js';
import { Cc040QueueTicketLink1794900100000 } from './1794900100000-Cc040QueueTicketLink.js';
import { QueueDeviceToken1795478500000 } from './1795478500000-QueueDeviceToken.js';
import { QueueMultiServiceVisit1795900000000 } from './1795900000000-QueueMultiServiceVisit.js';
import { QueueTicketCancellation1795950000000 } from './1795950000000-QueueTicketCancellation.js';

// Back up all three tables and transaction links before allowing data loss.
// down restores an EMPTY schema; restoring historical data requires the backup.
export class RemoveQueueModule1797400000000 {
  name = 'RemoveQueueModule1797400000000';
  async up(runner) {
    await assertTablesEmptyBeforeDrop(runner, this.name, ['queue_ticket_services', 'queue_tickets', 'queue_sequences']);
    await assertColumnsEmptyBeforeDrop(runner, this.name, 'transactions', ['queue_ticket_id', 'queue_wait_minutes']);
    await runner.query('DROP INDEX IF EXISTS transactions_queue_ticket_uq');
    await runner.query('ALTER TABLE transactions DROP CONSTRAINT IF EXISTS transactions_queue_ticket_fk');
    await runner.query('ALTER TABLE transactions DROP CONSTRAINT IF EXISTS transactions_queue_wait_ck');
    await runner.query('ALTER TABLE transactions DROP COLUMN IF EXISTS queue_ticket_id, DROP COLUMN IF EXISTS queue_wait_minutes');
    await runner.query('DROP TABLE IF EXISTS queue_ticket_services');
    await runner.query('DROP TABLE IF EXISTS queue_tickets');
    await runner.query('DROP TABLE IF EXISTS queue_sequences');
  }
  async down(runner) {
    await runner.query('ALTER TABLE transactions ADD COLUMN IF NOT EXISTS queue_ticket_id uuid, ADD COLUMN IF NOT EXISTS queue_wait_minutes integer');
    for (const Migration of [Cc039QueueTickets1794900000000, Cc040QueueTicketLink1794900100000, QueueDeviceToken1795478500000, QueueMultiServiceVisit1795900000000, QueueTicketCancellation1795950000000]) {
      await new Migration().up(runner);
    }
  }
}

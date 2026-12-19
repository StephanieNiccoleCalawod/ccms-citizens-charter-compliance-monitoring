import { assertColumnsEmptyBeforeDrop } from 'ccms-shared';
import { Cc040QueueWait1794900000000 } from './1794900000000-Cc040QueueWait.js';

// Run after all deployed analytics writers have stopped referencing the field.
// The guard requires a verified backup and operator approval for any historical values.
export class RemoveQueueWaitMinutes1797700000000 {
  name = 'RemoveQueueWaitMinutes1797700000000';
  async up(runner) {
    await assertColumnsEmptyBeforeDrop(runner, this.name, 'analytics_transactions', ['queue_wait_minutes']);
    await runner.query('ALTER TABLE analytics_transactions DROP COLUMN IF EXISTS queue_wait_minutes');
  }
  async down(runner) {
    // Recreate the nullable column and check. Recover historical values from the archive.
    await new Cc040QueueWait1794900000000().up(runner);
  }
}

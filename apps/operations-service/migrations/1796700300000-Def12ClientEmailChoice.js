import { assertColumnsEmptyBeforeDrop, assertMigrationObjects } from 'ccms-shared';

// No default and no backfill: null distinguishes legacy/imported rows from an explicit staff choice.
export class Def12ClientEmailChoice1796700300000 {
  name = 'Def12ClientEmailChoice1796700300000';

  async up(runner) {
    await assertMigrationObjects(runner, { 'column:transactions.client_has_email': 'boolean' });
    await runner.query('ALTER TABLE transactions ADD COLUMN IF NOT EXISTS client_has_email boolean');
  }

  async down(runner) {
    await assertColumnsEmptyBeforeDrop(runner, this.name, 'transactions', ['client_has_email']);
    await runner.query('ALTER TABLE transactions DROP COLUMN IF EXISTS client_has_email');
  }
}

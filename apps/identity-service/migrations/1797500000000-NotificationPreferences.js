import { readFileSync } from 'node:fs';
import { assertNewTablesCompatible, assertTablesEmptyBeforeDrop } from 'ccms-shared';

// REV-06: notification_preferences (one new table; nothing existing is touched). Expected catalog definitions are frozen in
// notification-preferences-schema.json (taken from a database built by the .up.sql file).
// Held: registered, so a manual `migrate:run` on Identity applies it. Do not run it without the PM's go, a backup and a rehearsal on a copy.
const expected = JSON.parse(readFileSync(new URL('./notification-preferences-schema.json', import.meta.url), 'utf8'));

export class NotificationPreferences1797500000000 {
  name = 'NotificationPreferences1797500000000';

  async up(runner) {
    if (await assertNewTablesCompatible(runner, expected)) return; // already there and identical (built by db:sync)
    await runner.query(readFileSync(new URL('./sql/1797500000000-NotificationPreferences.up.sql', import.meta.url), 'utf8'));
  }

  async down(runner) {
    // Dropping the table removes every person's email choices (they go back to the default, on): back up first.
    await assertTablesEmptyBeforeDrop(runner, this.name, ['notification_preferences']);
    await runner.query('DROP TABLE IF EXISTS notification_preferences');
  }
}

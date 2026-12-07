import { assertMigrationObjects } from 'ccms-shared';

// DEF-10 B: a complaint reference becomes 16 random characters in groups (CMP-20261207-XXXX-XXXX-XXXX-XXXX = 32 characters),
// so complaints.reference is widened from varchar(20) to varchar(40). Additive: every existing 6-character reference stays as it
// is (nothing is regenerated or invalidated) and the unique constraint complaints_reference_uq is kept. Run as the schema owner
// (DATABASE_ADMIN_URL), first on a copy of the database.
const EXPECTED = { 'column:complaints.reference': ['character varying(20) NOT NULL', 'character varying(40) NOT NULL'] };

export class ComplaintReferenceWiden1796900000000 {
  name = 'ComplaintReferenceWiden1796900000000';

  async up(runner) {
    await assertMigrationObjects(runner, EXPECTED);
    await runner.query('ALTER TABLE complaints ALTER COLUMN reference TYPE varchar(40)');
  }

  // Narrowing back would cut the new references, so it is refused while any reference is longer than 20 characters.
  async down(runner) {
    const [{ longer }] = await runner.query('SELECT count(*)::int AS longer FROM complaints WHERE char_length(reference) > 20');
    if (longer) throw new Error(`Reverting ${this.name} would cut ${longer} complaint reference(s). Nothing was changed.`);
    await runner.query('ALTER TABLE complaints ALTER COLUMN reference TYPE varchar(20)');
  }
}

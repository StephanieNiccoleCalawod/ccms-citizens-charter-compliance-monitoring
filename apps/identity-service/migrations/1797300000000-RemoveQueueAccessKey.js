// REV-02: the "View other staff's queue" permission (VIEW_OFFICE_QUEUE) goes with the Queue module. This takes the key out of the two
// CHECK constraints (access_requests_key_ck, account_permission_grants_key_ck). Old rows that still use the key would break the new
// constraint, so up refuses while any exist; take a backup first, then re-run with CCMS_ALLOW_DATA_LOSS=RemoveQueueAccessKey1797300000000
// to delete those rows (the requests and grants for the removed permission). down puts the old constraints back; it does NOT bring
// back rows that were deleted with the data-loss flag (only a backup does).
// Held: this migration is registered, so a manual `migrate:run` / `db:migrate` on Identity applies it (nothing runs it at startup,
// build, deploy or db:sync). Do not run it without the PM's go, a backup and a rehearsal on a copy.
const KEYS_NEW = "('REPORTS_PER_PERSON', 'RECORD_PAST_TRANSACTIONS', 'EXPORT_CSV')";
const KEYS_OLD = "('REPORTS_PER_PERSON', 'RECORD_PAST_TRANSACTIONS', 'EXPORT_CSV', 'VIEW_OFFICE_QUEUE')";
const CONSTRAINTS = [
  ['access_requests', 'access_requests_key_ck'],
  ['account_permission_grants', 'account_permission_grants_key_ck'],
];

const replaceConstraints = async (runner, keys) => {
  for (const [table, name] of CONSTRAINTS) {
    await runner.query(`ALTER TABLE ${table} DROP CONSTRAINT IF EXISTS ${name}`);
    await runner.query(`ALTER TABLE ${table} ADD CONSTRAINT ${name} CHECK (permission_key IN ${keys})`);
  }
};

export class RemoveQueueAccessKey1797300000000 {
  name = 'RemoveQueueAccessKey1797300000000';

  async up(runner) {
    const [{ requests }] = await runner.query("SELECT count(*)::int AS requests FROM access_requests WHERE permission_key = 'VIEW_OFFICE_QUEUE'");
    const [{ grants }] = await runner.query("SELECT count(*)::int AS grants FROM account_permission_grants WHERE permission_key = 'VIEW_OFFICE_QUEUE'");
    if (requests + grants > 0) {
      const allowed = (process.env.CCMS_ALLOW_DATA_LOSS ?? '').split(',').map((v) => v.trim());
      if (!allowed.includes(this.name)) {
        throw new Error(
          `Applying ${this.name} would delete ${requests} access request(s) and ${grants} grant(s) for the removed queue permission. Take a backup first, then re-run with CCMS_ALLOW_DATA_LOSS=${this.name} if the loss is intended.`,
        );
      }
      await runner.query("DELETE FROM account_permission_grants WHERE permission_key = 'VIEW_OFFICE_QUEUE'");
      await runner.query("DELETE FROM access_requests WHERE permission_key = 'VIEW_OFFICE_QUEUE'");
    }
    await replaceConstraints(runner, KEYS_NEW);
  }

  async down(runner) {
    await replaceConstraints(runner, KEYS_OLD);
  }
}

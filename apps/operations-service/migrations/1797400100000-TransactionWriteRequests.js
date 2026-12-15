import { assertTablesEmptyBeforeDrop } from 'ccms-shared';
export const WRITE_REQUESTS_SQL = `CREATE TABLE IF NOT EXISTS transaction_write_requests (
  actor_id uuid NOT NULL, request_key uuid NOT NULL, operation text NOT NULL,
  fingerprint varchar(64) NOT NULL, response jsonb NOT NULL,
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '24 hours'),
  PRIMARY KEY (actor_id, request_key)
)`;
export class TransactionWriteRequests1797400100000 {
  name = 'TransactionWriteRequests1797400100000';
  async up(runner) { await runner.query(WRITE_REQUESTS_SQL); }
  async down(runner) {
    await assertTablesEmptyBeforeDrop(runner, this.name, ['transaction_write_requests']);
    await runner.query('DROP TABLE IF EXISTS transaction_write_requests');
  }
}

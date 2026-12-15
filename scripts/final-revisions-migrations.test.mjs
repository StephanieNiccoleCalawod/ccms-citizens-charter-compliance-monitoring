import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createTestDatabase } from 'ccms-shared/testing';
import { entities } from '../apps/operations-service/src/lib/entities/index.js';
import { afterSync } from '../apps/operations-service/src/lib/after-sync.js';
import { RemoveQueueModule1797400000000 } from '../apps/operations-service/migrations/1797400000000-RemoveQueueModule.js';

test('REV-02 removal rehearses on a disposable copy: guard populated history, remove, preserve transactions, restore empty schema', async () => {
  const db = await createTestDatabase({ entities, afterSync });
  const migration = new RemoveQueueModule1797400000000();
  const previous = process.env.CCMS_ALLOW_DATA_LOSS;
  delete process.env.CCMS_ALLOW_DATA_LOSS;
  try {
    await migration.down(db.dataSource);
    await db.dataSource.query("INSERT INTO queue_sequences (office_id,queue_date,last_seq,last_order) VALUES ('00000000-0000-4000-8000-000000000001','2026-12-01',1,1)");
    await assert.rejects(migration.up(db.dataSource), /would delete|queue_sequences/i);
    assert.equal((await db.dataSource.query('SELECT count(*)::int n FROM queue_sequences'))[0].n, 1);
    // Synthetic backup in memory; the production backup is a separate operational requirement.
    const backup = await db.dataSource.query('SELECT * FROM queue_sequences');
    process.env.CCMS_ALLOW_DATA_LOSS = migration.name;
    await migration.up(db.dataSource);
    const [removed] = await db.dataSource.query("SELECT to_regclass('queue_tickets') tickets, to_regclass('queue_ticket_services') services, to_regclass('queue_sequences') sequences");
    assert.deepEqual(removed, { tickets: null, services: null, sequences: null });
    assert.equal((await db.dataSource.query("SELECT count(*)::int n FROM information_schema.columns WHERE table_name='transactions' AND column_name IN ('queue_ticket_id','queue_wait_minutes')"))[0].n, 0);
    await migration.down(db.dataSource);
    assert.equal((await db.dataSource.query('SELECT count(*)::int n FROM queue_sequences'))[0].n, 0);
    await db.dataSource.query('INSERT INTO queue_sequences (office_id,queue_date,last_seq,last_order) VALUES ($1,$2,$3,$4)', [backup[0].office_id, backup[0].queue_date, backup[0].last_seq, backup[0].last_order]);
    assert.deepEqual(await db.dataSource.query('SELECT * FROM queue_sequences'), backup);
  } finally {
    if (previous === undefined) delete process.env.CCMS_ALLOW_DATA_LOSS; else process.env.CCMS_ALLOW_DATA_LOSS = previous;
    await db.drop();
  }
});

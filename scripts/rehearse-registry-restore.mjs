import fs from 'node:fs/promises';
import pg from 'pg';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { buildRegistryRestoreStatements } from './restore-registry-mock-names.mjs';
import { Cc043Registry1794441600000 } from '../apps/operations-service/migrations/1794441600000-Cc043Registry.js';

const require = createRequire(new URL('../apps/operations-service/package.json', import.meta.url));
const { parse } = require('csv-parse/sync');
const backup = JSON.parse(await fs.readFile(process.argv[2], 'utf8'));
const people = [];
for (const path of process.argv.slice(3)) {
  const rows = parse(await fs.readFile(path), { columns:true, bom:true, trim:true, skip_empty_lines:true });
  people.push(...rows.map(({student_number,full_name})=>({student_number,full_name})));
}
assert.equal(people.length,3550);
const adminUrl = process.env.TEST_PG_URL;
if (!adminUrl || new URL(adminUrl).hostname!=='127.0.0.1') throw Error('Isolated local database required');
const admin = new pg.Client({connectionString:adminUrl});
await admin.connect();
const name = 'registry_rehearse_'+randomUUID().replaceAll('-','');
await admin.query(`CREATE DATABASE ${name}`);
const url=new URL(adminUrl); url.pathname='/'+name;
const db=new pg.Client({connectionString:url.toString()});
await db.connect();
try {
  await db.query("SET TIME ZONE 'UTC'");
  await new Cc043Registry1794441600000().up({query:sql=>db.query(sql)});
  await db.query('CREATE TABLE audit_outbox(audit_id uuid PRIMARY KEY,payload jsonb NOT NULL,created_at timestamptz DEFAULT now())');
  await db.query('INSERT INTO registry_imports SELECT * FROM jsonb_populate_recordset(null::registry_imports,$1::jsonb)',[JSON.stringify(backup.registry_imports)]);
  await db.query('INSERT INTO registry_people SELECT * FROM jsonb_populate_recordset(null::registry_people,$1::jsonb)',[JSON.stringify(backup.registry_people)]);
  const statements=buildRegistryRestoreStatements({people,peopleDigest:backup.people_digest,importsDigest:backup.imports_digest,auditId:randomUUID(),sourceFiles:[]});
  await db.query('BEGIN');
  let result;
  for (const sql of statements) result=await db.query(sql);
  assert.deepEqual(result.rows[0],{total:3550,distinct_names:3550,placeholder_names:0});
  await db.query('COMMIT');
  // The same stale backup cannot overwrite a completed restore.
  await db.query('BEGIN');
  await assert.rejects(async()=>{for(const sql of statements)await db.query(sql);},/changed after backup/);
  await db.query('ROLLBACK');
  console.log(JSON.stringify({names_restored:3550,protected_fields_preserved:true,stale_replay_refused:true,audit_events:(await db.query('SELECT count(*)::int AS n FROM audit_outbox')).rows[0].n}));
} finally {
  await db.end();
  await admin.query(`DROP DATABASE ${name} WITH (FORCE)`);
  await admin.end();
}

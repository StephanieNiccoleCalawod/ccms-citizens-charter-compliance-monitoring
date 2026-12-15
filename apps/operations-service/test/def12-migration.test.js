import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { createDataSource } from 'ccms-shared';
import { migrations } from '../migrations/index.js';
import { entities } from '../src/lib/entities/index.js';
import { insertTransaction } from './helpers.js';

test('DEF-12 migration on a database copy preserves legacy rows and protects saved choices', async () => {
  const adminUrl = new URL(process.env.TEST_PG_URL ?? 'postgres://postgres:postgres@127.0.0.1:55432/postgres');
  const base = new URL(adminUrl); base.pathname = '/';
  const suffix = randomBytes(5).toString('hex');
  const sourceName = 'def12_source_' + suffix, copyName = 'def12_copy_' + suffix;
  const admin = new pg.Client({connectionString: adminUrl.toString()}); await admin.connect();
  let source, copy;
  try {
   await admin.query('CREATE DATABASE '+sourceName);
   source=createDataSource({url:base+sourceName,entities,migrations:migrations.slice(0,migrations.findIndex((m)=>m.name==='Def12ClientEmailChoice1796700300000')),synchronize:false});
   await source.initialize(); await source.runMigrations({transaction:'each'});
   await insertTransaction(source, {client_email:null});
   await insertTransaction(source, {client_email:'synthetic@example.test'});
   const before=await source.query('SELECT * FROM transactions ORDER BY transaction_id');
   const priorSchemaLog=await source.driver.createSchemaBuilder().log();
   const priorQueries=priorSchemaLog.upQueries.map(q=>q.query).filter(q=>!q.includes('client_has_email'));
   await source.destroy();
   await admin.query('CREATE DATABASE '+copyName+' TEMPLATE '+sourceName);
   copy=createDataSource({url:base+copyName,entities,migrations:migrations.slice(0,migrations.findIndex((m)=>m.name==='Def12ClientEmailChoice1796700300000')+1),synchronize:false});await copy.initialize();
   const applied=await copy.runMigrations({transaction:'each'});
   assert.deepEqual(applied.map(m=>m.name),['Def12ClientEmailChoice1796700300000']);
   const after=await copy.query('SELECT * FROM transactions ORDER BY transaction_id');
   assert.deepEqual(after.map(({client_has_email,...row})=>{assert.equal(client_has_email,null);return row}),before);
   const [column]=await copy.query("SELECT data_type,is_nullable,column_default FROM information_schema.columns WHERE table_name='transactions' AND column_name='client_has_email'");
   assert.deepEqual(column,{data_type:'boolean',is_nullable:'YES',column_default:null});
   await copy.undoLastMigration({transaction:'each'});await copy.runMigrations({transaction:'each'});
   for(const choice of [true,false]){
    await copy.query('UPDATE transactions SET client_has_email=$1',[choice]);
    await assert.rejects(copy.undoLastMigration({transaction:'each'}));
   }
   await copy.query('UPDATE transactions SET client_has_email=NULL');
   await copy.undoLastMigration({transaction:'each'});await copy.runMigrations({transaction:'each'});
   const schemaLog=await copy.driver.createSchemaBuilder().log();
   assert.deepEqual(schemaLog.upQueries.map(q=>q.query),priorQueries);
   console.log(JSON.stringify({result:'PASS',rehearsal:'isolated local copy of a fully migrated pre-change synthetic database',source:sourceName,copy:copyName,migration:applied[0].name,rows_preserved:before.length,legacy_choice:null,column,roundtrip:'up/down/up passed',rollback_guard:'both true and false protected',new_column_schema_diff:0,unrelated_preexisting_schema_queries:priorQueries.length,production_accessed:false},null,2));
  }finally{
   for(const ds of [source,copy])if(ds?.isInitialized)await ds.destroy();
   for(const name of [copyName,sourceName])await admin.query('DROP DATABASE IF EXISTS '+name+' WITH (FORCE)');
   await admin.end();
  }

});

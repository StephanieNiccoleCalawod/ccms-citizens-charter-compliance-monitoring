import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { after, before, beforeEach, describe, it } from 'node:test';
import { J9bSmsReconciliation1796457600000 } from '../migrations/1796457600000-J9bSmsReconciliation.js';
import { importSmsTerms } from '../src/lib/calendar/sms-terms-import.js';
import { reconcileSmsTerms } from '../src/lib/calendar/sms-reconciliation.js';
import { resolveFmsTarget } from '../src/lib/calendar/fms-window.js';
import { listFmsDeclarations } from '../src/lib/calendar/declarations.js';
import { createException } from '../src/lib/calendar/exceptions.js';
import { dispatchSyncLogs } from '../src/lib/calendar/sync-dispatch.js';
import { SYSTEM_ACTOR } from '../src/lib/calendar/holiday-import.js';
import { createTerm } from '../src/lib/calendar/terms.js';
import { setupTestEnv } from './calendar-helpers.js';
import { catalogueFixture, termFixture } from './verified-fms-fixture.js';

let env;
before(async()=>{env=await setupTestEnv();});
after(async()=>env?.teardown());
beforeEach(async()=>{
  for(const table of ['sync_log','calendar_exceptions','sms_term_reconciliation_history','sms_term_removal_markers','sms_term_authority','sms_catalogue_state','term_dates','audit_outbox']) await env.ds.query('DELETE FROM '+table);
});
const first=()=>termFixture();
const second=()=>termFixture('2026-2S','2027-01-20','2027-05-30');
const corrected=()=>termFixture('2026-1S','2026-09-01','2027-01-31');
const deleted=()=>({...second(),status:'DELETED',deleted_at:'2026-12-04T01:00:00.000Z'});
const apply=(data,rev=1,mark='2026-12-04T00:00:00.000Z')=>reconcileSmsTerms(env.ds,catalogueFixture(data,rev,mark));
const rows=()=>env.ds.query('SELECT *,start_date::text AS s,end_date::text AS e FROM term_dates ORDER BY term_name');
const expectCode=(promise,code)=>assert.rejects(promise,error=>error.code===code);
const on={SMS_TERMS_ENABLED:'true',SMS_URL:'https://sms.example',SMS_SERVICE_TOKEN:'fixture-key'};
const reply=body=>async()=>new Response(JSON.stringify(body));

describe('J9 production migration and atomic reconciliation on PostgreSQL',()=>{
  it('admits the confirmed complete SMS catalogue and excludes retired and undated records from scheduling',async()=>{
    const fixture=JSON.parse(readFileSync(new URL('./fixtures/j9b-live-catalogue-20261205.json',import.meta.url),'utf8'));
    const result=await importSmsTerms(env.ds,{env:on,fetchImpl:reply(fixture.rawCatalogue)});
    assert.equal(result.state,'OK');
    assert.deepEqual((await rows()).map(r=>[r.term_name,r.s,r.e]),[
      ['2026-1S','2026-08-17','2026-12-22'],['2026-2027-SUM','2027-06-07','2027-07-18'],['2026-2S','2027-01-20','2027-05-30']]);
    const [state]=await env.ds.query('SELECT catalogue_payload FROM sms_catalogue_state');
    assert.equal(state.catalogue_payload.retired.length,7);
    assert.equal(state.catalogue_payload.undated[0].termCode,'2029-S');
    const fmsEnv={FMS_TERM_ID:'sms:pupqc:term:2026-1S'};
    for(const [code,from,to] of [['2026-1S','2026-08-17','2026-12-22'],['2026-2S','2027-01-20','2027-05-30'],['2026-2027-SUM','2027-06-07','2027-07-18']]){
      const page=await listFmsDeclarations(env.ds,{fromDate:from,untilDate:to},fmsEnv);
      assert.equal(page.schemaVersion,3);
      assert.deepEqual(page.scope,{termId:'sms:pupqc:term:'+code,fromDate:from,untilDate:to});
      assert.equal(page.totalCount,page.entries.length);
    }
    for(const [from,to] of [['2026-12-23','2027-01-19'],['2026-12-22','2027-01-20'],['2027-05-31','2027-06-06']]){
      await assert.rejects(listFmsDeclarations(env.ds,{fromDate:from,untilDate:to},fmsEnv),e=>e.status===422&&e.code==='FMS_CALENDAR_OUT_OF_RANGE');
    }
  });
  it('archives before extending across an overlapping semester, preserving complete before-images and IDs',async()=>{
    await apply([first(),second()]);
    const before=await rows();
    await assert.rejects(env.ds.query("UPDATE term_dates SET end_date='2027-01-31' WHERE term_name='2026-1S'"),e=>e.code==='23P01');
    const result=await apply([corrected(),deleted()],2,'2026-12-04T02:00:00.000Z');
    assert.deepEqual(result.archived,['2026-2S']);
    const after=await rows();
    assert.equal(after[0].term_id,before[0].term_id);
    assert.deepEqual([after[0].s,after[0].e],['2026-09-01','2027-01-31']);
    assert.equal(after[1].term_id,before[1].term_id);
    assert.equal(after[1].archived_at.toISOString(),deleted().deleted_at);
    const history=await env.ds.query("SELECT before_image FROM sms_term_reconciliation_history WHERE disposition='REMOVED'");
    assert.equal(history[0].before_image.term_id,before[1].term_id);
    assert.equal(history[0].before_image.end_date,'2027-05-30');
    assert.equal((await env.ds.query('SELECT * FROM sms_term_removal_markers')).length,1);
    await assert.rejects(new J9bSmsReconciliation1796457600000().down(env.ds.manager),/rollback refused/);
  });
  it('rolls back removals, new terms, history, audit and snapshots when any live term overlaps an omitted stored term',async()=>{
    await apply([first(),second()]);
    const before=JSON.stringify(await rows());
    const count=await env.ds.query('SELECT count(*)::int AS n FROM sync_log');
    await expectCode(apply([deleted(),termFixture('2026-MIDYEAR','2026-10-01','2026-11-01')],2,'2026-12-04T02:00:00.000Z'),'TERM_OVERLAP');
    assert.equal(JSON.stringify(await rows()),before);
    assert.equal((await env.ds.query('SELECT count(*)::int AS n FROM sms_term_reconciliation_history'))[0].n,0);
    assert.deepEqual(await env.ds.query('SELECT count(*)::int AS n FROM sync_log'),count);
  });
  it('rejects stale revisions, stale watermarks and conflicting identical revisions independently',async()=>{
    await apply([first()],10,'2026-12-04T02:00:00.000Z');
    await expectCode(apply([first()],9,'2026-12-04T03:00:00.000Z'),'SMS_CATALOGUE_STALE');
    await expectCode(apply([first()],11,'2026-12-04T01:00:00.000Z'),'SMS_CATALOGUE_STALE');
    await expectCode(apply([corrected()],10,'2026-12-04T02:00:00.000Z'),'SMS_CATALOGUE_EQUIVOCATION');
  });
  it('is idempotent across calls and keeps omitted terms and unrelated records unchanged',async()=>{
    await apply([first(),second()]);
    const before=await rows();
    const count=await env.ds.query('SELECT count(*)::int AS n FROM sync_log');
    assert.equal((await apply([second(),first()])).idempotent,true);
    assert.deepEqual(await env.ds.query('SELECT count(*)::int AS n FROM sync_log'),count);
    await apply([first()],2,'2026-12-04T02:00:00.000Z');
    assert.deepEqual((await rows())[1],before[1]);
  });
  it('persistent markers prevent reimport even through a later catalogue and preserve delivered synchronization records',async()=>{
    await apply([first(),second()]);
    await env.ds.query("UPDATE sync_log SET status='SENT' WHERE entity_id='2026-2S'");
    await apply([corrected(),deleted()],2,'2026-12-04T02:00:00.000Z');
    await expectCode(apply([first(),second()],3,'2026-12-04T03:00:00.000Z'),'SMS_TERM_REMOVAL_RECORDED');
    await expectCode(createTerm(env.ds,SYSTEM_ACTOR,{term_name:'2026-2S',start_date:'2030-01-01',end_date:'2030-02-01'},{env:{}}),'SMS_TERM_REMOVAL_RECORDED');
    assert.equal((await env.ds.query("SELECT status FROM sync_log WHERE entity_id='2026-2S'"))[0].status,'SENT');
  });
  it('rejects unversioned, incomplete, malformed, unsupported and disconnected catalogues without partial mutation',async()=>{
    const term=first();
    const unversioned=await importSmsTerms(env.ds,{env:on,fetchImpl:reply({count:1,total_count:1,data:[term]})});
    assert.equal(unversioned.reason,'SMS_CATALOGUE_UNVERSIONED');
    const incomplete=await importSmsTerms(env.ds,{env:on,fetchImpl:reply({revision:1,watermark:'2026-12-04T00:00:00Z',count:1,data:[term]})});
    assert.equal(incomplete.reason,'INCOMPLETE_RESPONSE');
    const bad=await importSmsTerms(env.ds,{env:on,fetchImpl:reply({count:2,total_count:2,data:[term]})});
    assert.equal(bad.reason,'INCOMPLETE_RESPONSE');
    for (const deleted_at of ['2026-02-30T00:00:00Z','2026-12-04T00:00:00']) {
      const malformed=await importSmsTerms(env.ds,{env:on,fetchImpl:reply({count:1,total_count:1,revision:1,watermark:'2026-12-04T00:00:00Z',data:[{...deleted(),deleted_at}]})});
      assert.equal(malformed.reason,'INVALID_RESPONSE');
    }
    for(const status of [401,403]) assert.equal((await importSmsTerms(env.ds,{env:on,fetchImpl:async()=>new Response('{}',{status})})).state,'KEY_REJECTED');
    const down=await importSmsTerms(env.ds,{env:on,fetchImpl:async()=>{throw new Error('secret endpoint');}});
    assert.equal(down.state,'UNAVAILABLE');
    assert.equal(JSON.stringify(down).includes('secret'),false);
    assert.equal((await rows()).length,0);
  });
  it('never imports or dispatches from Vercel Preview',async()=>{
    let calls=0;
    assert.equal((await importSmsTerms(env.ds,{env:{...on,VERCEL_ENV:'preview'},fetchImpl:async()=>{calls++;}})).skipped,true);
    assert.equal(calls,0);
    const previous=process.env.VERCEL_ENV;
    try {
      process.env.VERCEL_ENV='preview';
      assert.deepEqual(await dispatchSyncLogs(null,{fetchImpl:async()=>{calls++;}}),{sent:0,failed:0});
      assert.equal(calls,0);
    } finally {
      if(previous===undefined) delete process.env.VERCEL_ENV; else process.env.VERCEL_ENV=previous;
    }
  });
  it('uses verified FMS dates, rejects old boundaries and cursors, preserves tombstones and recurring holidays',async()=>{
    await apply([first(),second()]);
    const fmsEnv={FMS_TERM_ID:'sms:ccms-test:term:2026-1S',CAL_WINDOW_FROM:'2000-01-01',CAL_WINDOW_TO:'2099-12-31'};
    await createException(env.ds,SYSTEM_ACTOR,{exception_date:'2026-12-25',exception_type:'REGULAR_HOLIDAY',description:'Holiday',reason_category:'OTHER',is_recurring:true});
    await createException(env.ds,SYSTEM_ACTOR,{exception_date:'2026-09-10',exception_type:'REGULAR_HOLIDAY',description:'A',reason_category:'OTHER'});
    await createException(env.ds,SYSTEM_ACTOR,{exception_date:'2026-09-11',exception_type:'REGULAR_HOLIDAY',description:'B',reason_category:'OTHER'});
    const old=await listFmsDeclarations(env.ds,{fromDate:'2026-09-01',untilDate:'2026-12-20',limit:1},fmsEnv);
    await apply([corrected(),deleted()],2,'2026-12-04T02:00:00.000Z');
    const target=await resolveFmsTarget(env.ds.manager,fmsEnv);
    assert.deepEqual(target.window,{from:'2026-09-01',to:'2027-01-31'});
    await assert.rejects(listFmsDeclarations(env.ds,{fromDate:'2026-08-31',untilDate:'2027-01-31'},fmsEnv));
    await expectCode(listFmsDeclarations(env.ds,{fromDate:'2026-09-01',untilDate:'2026-12-20',limit:1,cursor:old.nextCursor},fmsEnv),'FMS_SCOPE_CHANGED');
    const full=await listFmsDeclarations(env.ds,{fromDate:'2026-09-01',untilDate:'2027-01-31'},fmsEnv);
    assert.equal(full.schemaVersion,3);
    assert.ok(full.entries.some(e=>e.declaration?.date==='2026-12-25'));
    await expectCode(resolveFmsTarget(env.ds.manager,{FMS_TERM_ID:'sms:ccms-test:term:2026-2S'}),'FMS_TERM_UNVERIFIED');
  });
  it('does not dispatch obsolete FMS messages or archived term snapshots',async()=>{
    await apply([first(),second()]);
    await createException(env.ds,SYSTEM_ACTOR,{exception_date:'2026-10-10',exception_type:'REGULAR_HOLIDAY',description:'Queued old scope',reason_category:'OTHER'});
    await apply([corrected(),deleted()],2,'2026-12-04T02:00:00.000Z');
    let calls=0;
    await dispatchSyncLogs(env.ds,{enabledConsumers:['FMS'],urls:{FMS:'https://fms.example'},receiverTokens:{FMS:'fixture'},fetchImpl:async()=>{calls++;return new Response('{}');}});
    assert.equal(calls,0);
    assert.equal((await env.ds.query("SELECT count(*)::int AS n FROM sync_log WHERE consumer_system='AUDIT' AND entity_id='2026-2S' AND status IN ('PENDING','FAILED')"))[0].n,0);
  });
});

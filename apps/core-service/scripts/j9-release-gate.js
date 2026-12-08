// Explicit exact-commit production-only gate. Uses existing server-side secrets; never prints them.
import { createDataSource, runMigrationCli } from 'ccms-shared';
import { entities } from '../src/lib/entities/index.js';
import { baseline, migrations } from '../migrations/index.js';
import { fetchSmsCatalogue } from '../src/lib/calendar/sms-terms-client.js';
import { validateCatalogue, reconcileSmsTerms } from '../src/lib/calendar/sms-reconciliation.js';
import { listFmsDeclarations } from '../src/lib/calendar/declarations.js';

const EXPECTED = [
  ['2026-1S','2026-08-17','2026-12-22','ACTIVE'],
  ['2026-2S','2027-01-20','2027-05-30','UPCOMING'],
  ['2026-2027-SUM','2027-06-07','2027-07-18','UPCOMING'],
];
const BASELINE_DIGEST='5231041b763a20645963e6a01e8ec5c4';
const MIGRATION='J9bSmsReconciliation1796457600000';
function check(value,code) {
  if(!value) throw Object.assign(new Error(code),{code});
}
function evidence(stage,data) {
  console.log('J9_RELEASE '+JSON.stringify({stage,...data}));
}
async function verifySnapshot(db,[code,from,to],baselineRows) {
  const termId='sms:pupqc:term:'+code;
  const entries=[];
  let cursor,first;
  do {
    const page=await listFmsDeclarations(db,{fromDate:from,untilDate:to,termId,limit:100,...(cursor?{cursor}:{})});
    check(page.schemaVersion===3&&page.scope.termId===termId&&page.scope.fromDate===from&&page.scope.untilDate===to,'J9_SNAPSHOT_SCOPE');
    first??=page;
    check(page.snapshotId===first.snapshotId&&page.watermark===first.watermark&&page.totalCount===first.totalCount,'J9_SNAPSHOT_CHANGED');
    entries.push(...page.entries);
    cursor=page.nextCursor;
    check(!cursor||entries.length<page.totalCount,'J9_SNAPSHOT_CURSOR');
  } while(cursor);
  check(entries.length===first.totalCount&&first.watermark>=87,'J9_SNAPSHOT_INCOMPLETE');
  const byId=new Map(entries.map(e=>[e.entityId,e]));
  check(byId.size===entries.length,'J9_DUPLICATE_DECLARATION');
  const start=Date.parse(from+'T00:00:00+08:00'),end=Date.parse(to+'T24:00:00+08:00');
  for(const e of entries) {
    check(e.scope.termId===termId,'J9_ENTRY_SCOPE');
    if(e.changeKind==='REMOVE') { check(e.declaration===null,'J9_TOMBSTONE'); continue; }
    const interval=e.declaration?.interval;
    check(e.changeKind==='UPSERT'&&interval&&Date.parse(interval.startsAt)>=start&&Date.parse(interval.endsAt)<=end&&Date.parse(interval.endsAt)>Date.parse(interval.startsAt),'J9_ENTRY_OUT_OF_RANGE');
  }
  if(code==='2026-1S') {
    check(baselineRows.length===28,'J9_BASELINE_COUNT');
    for(const row of baselineRows) {
      const e=byId.get(row.exception_id);
      check(e&&e.entityRevision===row.revision&&e.changeKind===(row.removed?'REMOVE':'UPSERT'),'J9_BASELINE_ENTRY_MISMATCH');
      if(!row.removed) {
        const d=e.declaration;
        const applies=row.applies_to==='BOTH'?['CLASSES','WORK']:[row.applies_to];
        check(d.scope===(row.office_scoped?'OFFICE':'CAMPUS')&&applies.length===d.appliesTo.length&&applies.every(x=>d.appliesTo.includes(x))&&d.effect===(row.applies_to==='WORK'?'':row.class_mode),'J9_BASELINE_CLASSIFICATION');
      }
    }
  }
  evidence('SNAPSHOT_VERIFIED',{termId,from,to,watermark:first.watermark,totalCount:entries.length,active:entries.filter(e=>e.changeKind==='UPSERT').length,removed:entries.filter(e=>e.changeKind==='REMOVE').length});
}
const fingerprint=db=>db.query("SELECT count(*)::int AS n,sum(revision)::int AS watermark,md5(string_agg(to_jsonb(c)::text,',' ORDER BY exception_id)) AS digest FROM calendar_exceptions c");
async function main() {
  const env=process.env;
  if(env.VERCEL_ENV!=='production'||!env.J9_RELEASE_COMMIT) return;
  check(env.J9_RELEASE_COMMIT===env.VERCEL_GIT_COMMIT_SHA&&env.VERCEL_GIT_COMMIT_REF==='codebase-for-deployment','J9_UNAPPROVED_COMMIT');
  check(env.DB_TARGET==='hosted'&&env.FMS_TERM_ID==='sms:pupqc:term:2026-1S','J9_TARGET_CONFIG');
  const url=new URL(env.DATABASE_ADMIN_URL||env.DATABASE_URL);
  const host='ep-calm-boat-a1pg9gig.ap-southeast-1.aws.neon.tech';
  check(url.pathname==='/ccms_core'&&(url.hostname===host||url.hostname===host.replace('.','-pooler.')),'J9_WRONG_DATABASE');
  url.hostname=host;
  const direct=url.toString();
  const input=await fetchSmsCatalogue({env});
  check(!input.skipped,'J9_SMS_NOT_CONFIGURED');
  const validated=validateCatalogue(input);
  check(validated.terms.length===EXPECTED.length&&EXPECTED.every(([code,from,to,status])=>validated.terms.some(t=>t.termCode===code&&t.startDate===from&&t.endDate===to&&t.status===status)),'J9_SMS_SCOPE_CHANGED');
  evidence('SMS_AUTHENTICATED',{revision:validated.revision,watermark:validated.watermark,active:validated.terms.length,retired:validated.retired.length,undated:validated.undated.length,deleted:validated.deleted.length});
  const db=createDataSource({url:direct,entities,migrations,synchronize:false});
  await db.initialize();
  try {
    const [target]=await db.query('SELECT current_database() AS db');
    check(target.db==='ccms_core','J9_WRONG_DATABASE');
    const recorded=await db.query('SELECT name FROM typeorm_migrations ORDER BY timestamp');
    const known=migrations.map(m=>new m().name);
    check(recorded.every(r=>known.includes(r.name))&&known.filter(n=>!recorded.some(r=>r.name===n)).every(n=>n===MIGRATION),'J9_UNEXPECTED_MIGRATIONS');
    const [before]=await fingerprint(db);
    check(before.n===66&&before.watermark===87&&before.digest===BASELINE_DIGEST,'J9_BACKUP_BASELINE_CHANGED');
    const baselineRows=await db.query("SELECT exception_id,revision,removed_at IS NOT NULL AS removed,applies_to,class_mode,office_id IS NOT NULL AS office_scoped FROM calendar_exceptions WHERE exception_date BETWEEN '2026-08-17' AND '2026-12-22' ORDER BY exception_id");
    const result=await runMigrationCli({service:'core',argv:['run','--confirm=ccms_core'],env:{...env,DATABASE_ADMIN_URL:direct},createSource:u=>createDataSource({url:u,entities,migrations,synchronize:false}),baseline,log:line=>{if(/^Applied: |^No pending migrations\.$/.test(line)) evidence('MIGRATION_CLI',{result:line});}});
    check(result===0,'J9_MIGRATION_FAILED');
    const [migration]=await db.query('SELECT count(*)::int AS n FROM typeorm_migrations WHERE name=$1',[MIGRATION]);
    check(migration.n===1,'J9_MIGRATION_MISSING');
    const sourceRef=new URL(env.SMS_URL||env.AUDIT_URL).origin+'/api/v1/terms';
    const admitted=await reconcileSmsTerms(db,input,{sourceRef});
    check(admitted.state==='OK','J9_ADMISSION_FAILED');
    const [after]=await fingerprint(db);
    check(after.n===before.n&&after.watermark===before.watermark&&after.digest===before.digest,'J9_CALENDAR_MUTATED');
    evidence('RECONCILED',{operationId:admitted.operationId,added:admitted.added,updated:admitted.updated,archived:admitted.archived,retired:admitted.retired,undated:admitted.undated,notInSms:admitted.not_in_sms,unchanged:admitted.unchanged,idempotent:admitted.idempotent,calendarWatermark:after.watermark});
    for(const term of EXPECTED) await verifySnapshot(db,term,baselineRows);
    for(const [fromDate,untilDate] of [['2026-12-23','2027-01-19'],['2026-12-22','2027-01-20'],['2027-05-31','2027-06-06']]) {
      let rejected=false;
      try { await listFmsDeclarations(db,{fromDate,untilDate}); }
      catch(err) { rejected=err?.status===422&&err?.code==='FMS_CALENDAR_OUT_OF_RANGE'; }
      check(rejected,'J9_OUT_OF_RANGE_CONTRACT');
    }
    evidence('RELEASE_GATE_PASSED',{outOfRangeStatus:422,errorCode:'FMS_CALENDAR_OUT_OF_RANGE',oldSyncReplayed:false});
  } finally { await db.destroy(); }
}
main().catch(err=>{
  const code=typeof err?.code==='string'&&/^[A-Z0-9_]{1,80}$/.test(err.code)?err.code:'J9_RELEASE_FAILED';
  evidence('FAILED',{code});
  process.exitCode=1;
});

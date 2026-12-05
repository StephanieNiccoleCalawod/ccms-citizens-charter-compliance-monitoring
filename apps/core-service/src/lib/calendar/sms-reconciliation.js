import { createHash, randomUUID } from 'node:crypto';
import { Errors, isValidManilaDate, recordAudit } from 'ccms-shared';
import { lockCalendar } from './calendar-rules.js';
import { SYSTEM_ACTOR } from './holiday-import.js';
import { enqueueTermSnapshot, smsTermCode } from './sms-snapshot.js';
import { resolveFmsTarget } from './fms-window.js';

const fail = (code) => { throw Errors.conflict('The SMS catalogue cannot be reconciled safely', code); };
const ordered = (terms) => [...terms].sort((a,b) => a.termCode.localeCompare(b.termCode));

/** Admit only the complete, versioned ACMS contract. No sequence or per-term revision is invented. */
export function validateCatalogue(input) {
  if (!input?.versioned || !Number.isSafeInteger(input.revision) || input.revision < 0 || !input.watermark) fail('SMS_CATALOGUE_UNVERSIONED');
  if (input.complete !== true || !Array.isArray(input.terms) || !Array.isArray(input.deleted)) fail('INCOMPLETE_RESPONSE');
  const seen = new Set();
  for (const term of [...input.terms,...input.deleted]) {
    if (!/^\d{4}-(1S|2S|MIDYEAR)$/.test(term.termCode) || seen.has(term.termCode)) fail('SMS_TERM_INVALID');
    seen.add(term.termCode);
    if (term.status === 'DELETED') {
      if (!term.deletedAt || !Number.isFinite(Date.parse(term.deletedAt))) fail('SMS_DELETION_INVALID');
    } else if (!['UPCOMING','ACTIVE','CLOSED','ARCHIVED'].includes(term.status)
      || !isValidManilaDate(term.startDate) || !isValidManilaDate(term.endDate) || term.endDate <= term.startDate
      || (term.academicYear !== null && typeof term.academicYear !== 'string')) fail('SMS_TERM_INVALID');
  }
  if (!Number.isFinite(Date.parse(input.watermark))) fail('SMS_CATALOGUE_UNVERSIONED');
  const terms = ordered(input.terms);
  const deleted = ordered(input.deleted);
  const canonical = { revision:input.revision,watermark:input.watermark,terms,deleted };
  return {...input,terms,deleted,hash:createHash('sha256').update(JSON.stringify(canonical)).digest('hex')};
}

/** Archive first, update all live terms, snapshot and audit within the same calendar-locked transaction. */
export async function reconcileSmsTerms(dataSource,input,{actor=SYSTEM_ACTOR,sourceRef='ACMS GET /api/v1/terms'}={}) {
  const catalogue=validateCatalogue(input);
  try {
    return await dataSource.transaction(async manager => {
      await manager.query("SET LOCAL lock_timeout='3s'");
      await lockCalendar(manager);
      await manager.query('SET CONSTRAINTS term_dates_no_overlap DEFERRED');
      const [state]=await manager.query('SELECT * FROM sms_catalogue_state WHERE id=1 FOR UPDATE');
      if (state) {
        if (BigInt(catalogue.revision)<BigInt(state.revision) || Date.parse(catalogue.watermark)<new Date(state.watermark).getTime()) fail('SMS_CATALOGUE_STALE');
        if (BigInt(catalogue.revision)===BigInt(state.revision)) {
          if (catalogue.hash!==state.payload_hash) fail('SMS_CATALOGUE_EQUIVOCATION');
          return {state:'OK',operationId:state.operation_id,idempotent:true,added:[],updated:[],archived:[],unchanged:catalogue.terms.length,not_in_sms:[]};
        }
      }
      const operationId=randomUUID();
      const rows=await manager.query(`SELECT t.*,to_jsonb(t) AS before_image,start_date::text AS start_date,end_date::text AS end_date
        FROM term_dates t ORDER BY term_id FOR UPDATE`);
      const markers=await manager.query('SELECT * FROM sms_term_removal_markers');
      const find = code => {
        const matches=rows.filter(t=>smsTermCode(t.term_name)===code);
        if(matches.length>1) fail('SMS_TERM_MAPPING_AMBIGUOUS');
        return matches[0];
      };
      const result={state:'OK',operationId,idempotent:false,added:[],updated:[],archived:[],unchanged:0,not_in_sms:[]};
      const history=(row,disposition,deletedAt=null)=>manager.query(`INSERT INTO sms_term_reconciliation_history
        (operation_id,term_id,before_image,disposition,revision,watermark,deleted_at) VALUES($1,$2,$3::jsonb,$4,$5,$6,$7)`,
      [operationId,row.term_id,JSON.stringify(row.before_image),disposition,catalogue.revision,catalogue.watermark,deletedAt]);
      for(const removal of catalogue.deleted) {
        const row=find(removal.termCode);
        const marker=markers.find(m=>m.term_code===removal.termCode);
        if(marker && new Date(marker.deleted_at).toISOString()!==removal.deletedAt) fail('SMS_DELETION_CONFLICT');
        if(row && !row.archived_at) {
          await history(row,'REMOVED',removal.deletedAt);
          await manager.query('UPDATE term_dates SET archived_at=$2 WHERE term_id=$1',[row.term_id,removal.deletedAt]);
          result.archived.push(removal.termCode);
        }
        await manager.query(`INSERT INTO sms_term_removal_markers(term_code,term_id,deleted_at,revision,watermark,operation_id)
          VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(term_code) DO NOTHING`,
        [removal.termCode,row?.term_id??null,removal.deletedAt,catalogue.revision,catalogue.watermark,operationId]);
        await manager.query('DELETE FROM sms_term_authority WHERE term_code=$1',[removal.termCode]);
        await manager.query(`UPDATE sync_log SET status='SUPERSEDED' WHERE consumer_system='AUDIT'
          AND entity_type='term_snapshot' AND entity_id=$1 AND status IN ('PENDING','FAILED')`,[removal.termCode]);
      }
      for(const term of catalogue.terms) {
        const row=find(term.termCode);
        if(markers.some(m=>m.term_code===term.termCode) || row?.archived_at) fail('SMS_TERM_REMOVAL_RECORDED');
        const termId=row?.term_id??randomUUID();
        const changed=row && (row.start_date!==term.startDate || row.end_date!==term.endDate || row.academic_year!==term.academicYear);
        if(changed) {
          await history(row,'MODIFIED');
          await manager.query('UPDATE term_dates SET start_date=$2,end_date=$3,academic_year=$4,updated_at=now() WHERE term_id=$1',
            [termId,term.startDate,term.endDate,term.academicYear]);
          result.updated.push(term.termCode);
        } else if(!row) {
          await manager.query('INSERT INTO term_dates(term_id,term_name,start_date,end_date,academic_year) VALUES($1,$2,$3,$4,$5)',
            [termId,term.termCode,term.startDate,term.endDate,term.academicYear]);
          result.added.push(term.termCode);
        } else result.unchanged++;
        await manager.query(`INSERT INTO sms_term_authority(term_code,term_id,revision,watermark,status,start_date,end_date,operation_id)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(term_code) DO UPDATE SET
          revision=$3,watermark=$4,status=$5,start_date=$6,end_date=$7,operation_id=$8,recorded_at=now()`,
        [term.termCode,termId,catalogue.revision,catalogue.watermark,term.status,term.startDate,term.endDate,operationId]);
        if(changed || !row) await enqueueTermSnapshot(manager,{term_id:termId,term_name:row?.term_name??term.termCode,start_date:term.startDate,end_date:term.endDate});
      }
      const seen=new Set([...catalogue.terms,...catalogue.deleted].map(t=>t.termCode));
      result.not_in_sms=rows.filter(r=>!r.archived_at&&!seen.has(smsTermCode(r.term_name))).map(r=>r.term_name);
      await manager.query(`INSERT INTO sms_catalogue_state(id,revision,watermark,payload_hash,operation_id,source_ref)
        VALUES(1,$1,$2,$3,$4,$5) ON CONFLICT(id) DO UPDATE SET revision=$1,watermark=$2,payload_hash=$3,
        operation_id=$4,source_ref=$5,recorded_at=now()`,[catalogue.revision,catalogue.watermark,catalogue.hash,operationId,sourceRef]);
      // Supersede old FMS windows atomically; delivered rows and calendar declarations are never changed.
      if(result.updated.length || result.archived.length) {
        let target=null;
        try { target=await resolveFmsTarget(manager); }
        catch(error) { if(!['FMS_TERM_UNVERIFIED','FMS_TERM_MAPPING_INVALID'].includes(error.code))throw error; }
        if(process.env.FMS_TERM_ID) await manager.query(`UPDATE sync_log SET status='SUPERSEDED'
          WHERE consumer_system='FMS' AND status IN ('PENDING','FAILED') AND payload->>'schemaVersion'='3'
            AND payload->'scope'->>'termId'=$1 AND calendar_scope IS DISTINCT FROM $2`,
        [process.env.FMS_TERM_ID,target?.scopeHash??null]);
      }
      await recordAudit(manager,{actor,action:'SMS_TERMS_RECONCILED',entityType:'sms_catalogue',entityId:operationId,
        before:state?{revision:state.revision,watermark:state.watermark}:null,
        after:{...result,revision:catalogue.revision,watermark:catalogue.watermark,payload_hash:catalogue.hash}});
      await manager.query('SET CONSTRAINTS term_dates_no_overlap IMMEDIATE');
      return result;
    });
  } catch(error) {
    if((error?.code??error?.driverError?.code)==='23P01') fail('TERM_OVERLAP');
    throw error;
  }
}

import { createHash } from 'node:crypto';
import { Errors } from 'ccms-shared';
import { fmsTarget } from './message.js';

export async function resolveFmsTarget(manager,env=process.env) {
  const termId=env.FMS_TERM_ID?.trim();
  if(!termId) return null;
  const match=/^sms:([^:]+):term:(\d{4}-(?:1S|2S|MIDYEAR))$/.exec(termId);
  if(!match) throw Errors.unavailable('The FMS term mapping is invalid','FMS_TERM_MAPPING_INVALID');
  const rows=await manager.query(`SELECT t.start_date::text AS start_date,t.end_date::text AS end_date,a.status
    FROM sms_term_authority a JOIN term_dates t ON t.term_id=a.term_id
    WHERE a.term_code=$1 AND t.archived_at IS NULL AND t.start_date=a.start_date AND t.end_date=a.end_date
      AND regexp_replace(upper(t.term_name),'-MY$','-MIDYEAR')=$1
      AND NOT EXISTS(SELECT 1 FROM sms_term_removal_markers m WHERE m.term_code=a.term_code)`,[match[2]]);
  if(rows.length!==1) throw Errors.unavailable('The FMS term needs verified SMS dates','FMS_TERM_UNVERIFIED');
  const row=rows[0];
  const scopeHash=createHash('sha256').update(JSON.stringify([termId,row.start_date,row.end_date,row.status])).digest('hex');
  return {...fmsTarget(env,{from:row.start_date,to:row.end_date}),scopeHash};
}

export async function resolveCalendarWindow(manager) {
  const [row]=await manager.query(`SELECT min(start_date)::text AS "from",max(end_date)::text AS "to"
    FROM term_dates WHERE archived_at IS NULL`);
  return row?.from&&row?.to?row:null;
}

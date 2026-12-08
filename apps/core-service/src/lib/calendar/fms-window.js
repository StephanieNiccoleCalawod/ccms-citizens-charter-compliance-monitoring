import { createHash } from 'node:crypto';
import { AppError, Errors } from 'ccms-shared';
import { fmsTarget, inFmsTerm } from './message.js';

const MAPPING=/^sms:([^:]+):term:((?:\d{4}-(?:1S|2S|MIDYEAR)|\d{4}-\d{4}-SUM))$/;
export const fmsOutOfRange=()=>new AppError(422,'FMS_CALENDAR_OUT_OF_RANGE','The range must lie inside one verified FMS academic term');

export async function resolveFmsTargets(manager,env=process.env) {
  const anchor=env.FMS_TERM_ID?.trim();
  if(!anchor) return [];
  const match=MAPPING.exec(anchor);
  if(!match) throw Errors.unavailable('The FMS term mapping is invalid','FMS_TERM_MAPPING_INVALID');
  const rows=await manager.query(`SELECT a.term_code,t.start_date::text AS start_date,t.end_date::text AS end_date,a.status
    FROM sms_term_authority a JOIN term_dates t ON t.term_id=a.term_id
    JOIN sms_catalogue_state s ON s.id=1 AND a.revision=s.revision AND a.watermark=s.watermark
    WHERE a.status IN ('ACTIVE','UPCOMING') AND t.archived_at IS NULL AND t.start_date=a.start_date AND t.end_date=a.end_date
      AND regexp_replace(upper(t.term_name),'-MY$','-MIDYEAR')=a.term_code
      AND NOT EXISTS(SELECT 1 FROM sms_term_removal_markers m WHERE m.term_code=a.term_code)
    ORDER BY t.start_date`);
  return rows.map(row=>{
    const termId=`sms:${match[1]}:term:${row.term_code}`;
    const scopeHash=createHash('sha256').update(JSON.stringify([termId,row.start_date,row.end_date,row.status])).digest('hex');
    return {...fmsTarget({...env,FMS_TERM_ID:termId},{from:row.start_date,to:row.end_date}),scopeHash};
  });
}

// Keep the configured mapping as a compatibility entry point. Dispatch uses each message's exact term.
export async function resolveFmsTarget(manager,env=process.env,termId=env.FMS_TERM_ID?.trim()) {
  if(!env.FMS_TERM_ID?.trim()) return null;
  const targets=await resolveFmsTargets(manager,env);
  const target=targets.find(t=>t.termId===termId);
  if(!target) throw Errors.unavailable('The FMS term needs verified SMS dates','FMS_TERM_UNVERIFIED');
  return target;
}

export async function resolveFmsRange(manager,env,from,to,termId) {
  if(!env.FMS_TERM_ID?.trim()) throw Errors.unavailable('The FMS calendar term is not configured (FMS_TERM_ID)','FMS_TERM_NOT_CONFIGURED');
  const targets=await resolveFmsTargets(manager,env);
  if(!targets.length) throw Errors.unavailable('The FMS term needs verified SMS dates','FMS_TERM_UNVERIFIED');
  const matches=targets.filter(t=>(termId===undefined||t.termId===termId)&&inFmsTerm(t,from)&&inFmsTerm(t,to));
  if(matches.length!==1) throw fmsOutOfRange();
  return matches[0];
}

export async function resolveCalendarWindow(manager) {
  const [row]=await manager.query(`SELECT min(start_date)::text AS "from",max(end_date)::text AS "to"
    FROM term_dates WHERE archived_at IS NULL`);
  return row?.from&&row?.to?row:null;
}

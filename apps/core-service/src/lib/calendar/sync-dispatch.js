import { lockCalendar } from './calendar-rules.js';
import { resolveFmsTargets } from './fms-window.js';
import { smsTermCode } from './sms-snapshot.js';
import { randomUUID } from 'node:crypto';
import { SyncLog } from '../entities/index.js';
import { SMS_CONSUMER, SNAPSHOT_ENTITY_TYPE, interpretReply, toSmsWire } from './sms-snapshot.js';

/**
 * Sends due SyncLog rows (PENDING or FAILED, with attempts left) to FMS_URL / AUDIT_URL with the
 * receiver's Bearer token. Success marks the row SENT; a failure marks it FAILED and schedules the next
 * try after retryIntervalMs, until maxAttempts. A failed push never touches the saved change.
 * Re-sending is safe: the payload is stored once and sent again unchanged (a calendar message keeps its messageId).
 * enabledConsumers (EB16): rows of a receiver that is switched off are not touched and not sent; they wait as PENDING.
 * onlySmsEntityTypes: when set (a list), the SMS queue (AUDIT) sends only rows of those entity types; its other rows wait as
 * PENDING and are not sent. The SMS ingest route understands term snapshots only (see sms-snapshot.js toSmsWire).
 */
export async function dispatchSyncLogs(
  dataSource,
  { urls, receiverTokens, fetchImpl = fetch, retryIntervalMs = 60_000, maxAttempts = 20, batchSize = 50, timeoutMs = 5000, leaseMs = 60_000, now = () => new Date(), enabledConsumers = ['FMS', 'AUDIT'], onlySmsEntityTypes = null },
) {
  if (process.env.VERCEL_ENV === 'preview') return {sent:0,failed:0};
  // Claim the due rows atomically (SKIP LOCKED) and push their next attempt forward by a lease, so two
  // overlapping cron runs never send the same row. A run that dies midway leaves the lease to expire.
  const claimed = await dataSource.query(
    `UPDATE sync_log SET next_attempt_at = $3
     WHERE sync_id IN (
       SELECT sync_id FROM sync_log
       WHERE status IN ('PENDING', 'FAILED') AND attempts < $1 AND next_attempt_at <= $2
         AND consumer_system = ANY($5::text[])
         AND ($6::text[] IS NULL OR consumer_system <> 'AUDIT' OR entity_type = ANY($6::text[]))
       ORDER BY created_at ASC LIMIT $4
       FOR UPDATE SKIP LOCKED)
     RETURNING sync_id, consumer_system, entity_type, payload, created_at, calendar_scope`,
    [maxAttempts, now(), new Date(now().getTime() + leaseMs), batchSize, enabledConsumers, onlySmsEntityTypes],
  );
  // TypeORM returns [rows, count] for UPDATE ... RETURNING.
  const claimedRows = Array.isArray(claimed[0]) ? claimed[0] : claimed;
  const due = claimedRows
    .map((r) => ({ syncId: r.sync_id, consumerSystem: r.consumer_system, entityType: r.entity_type, payload: r.payload, createdAt: r.created_at, calendarScope:r.calendar_scope }))
    .sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));

  let sent = 0;
  let failed = 0;
  for (const row of due) {
    await dataSource.transaction(async manager => {
    // Serialize provider sends with reconciliation, then re-read the claimed row. A superseded lease is never sent.
    await lockCalendar(manager);
    const repo=manager.getRepository(SyncLog);
    const [current]=await manager.query('SELECT status FROM sync_log WHERE sync_id=$1',[row.syncId]);
    if (!current || !['PENDING','FAILED'].includes(current.status)) return;
    let obsolete=false;
    if(row.consumerSystem==='FMS' && row.payload?.schemaVersion===3) {
      if(!process.env.FMS_TERM_ID?.trim())return;
      let targets;
      try { targets=await resolveFmsTargets(manager); }
      catch(error) { if(['FMS_TERM_UNVERIFIED','FMS_TERM_MAPPING_INVALID'].includes(error.code))return; throw error; }
      if(!targets.length)return;
      const target=targets.find(t=>t.termId===row.payload.scope?.termId);
      obsolete=!target || row.calendarScope!==target.scopeHash;
    }
    if(row.consumerSystem===SMS_CONSUMER && row.entityType===SNAPSHOT_ENTITY_TYPE) {
      const code=smsTermCode(row.payload.termCode);
      if(code) {
      const terms=await manager.query(`SELECT start_date::text AS f,end_date::text AS t FROM term_dates
        WHERE archived_at IS NULL AND regexp_replace(upper(term_name),'-MY$','-MIDYEAR')=$1
          AND NOT EXISTS(SELECT 1 FROM sms_term_removal_markers WHERE term_code=$1)`,[code]);
      obsolete=terms.length!==1 || terms[0].f!==row.payload.from || terms[0].t!==row.payload.to;
      }
    }
    if(obsolete) { await repo.update({syncId:row.syncId},{status:'SUPERSEDED'}); return; }
    const url = urls?.[row.consumerSystem];
    const token = receiverTokens?.[row.consumerSystem];
    const attemptAt = now();
    try {
      if (!url) throw new Error(`${row.consumerSystem}_URL is not configured`);
      if (!token) throw new Error(`${row.consumerSystem} Bearer token is not configured`);
      // SMS ingests its own body for a term snapshot (sms-snapshot.js); everything else is sent as stored.
      const smsSnapshot = row.consumerSystem === SMS_CONSUMER && row.entityType === SNAPSHOT_ENTITY_TYPE;
      const body = smsSnapshot ? toSmsWire(row.payload) : row.payload;
      const response = await fetchImpl(url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${token}`,
          'x-correlation-id': randomUUID(),
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
      const text = await (response.text?.() ?? Promise.resolve('')).catch(() => '');
      if (!response.ok) {
        // TT6: FMS and SMS both stop after a refused key. Keep the existing terminal-attempt convention;
        // a Super Admin can explicitly requeue the same row once the receiver key has been corrected.
        if (response.status === 401 && (row.consumerSystem === SMS_CONSUMER || row.consumerSystem === 'FMS')) {
          const receiver = row.consumerSystem === 'FMS' ? 'FMS' : 'SMS';
          const refused = new Error(`KEY_REJECTED: ${receiver} refused our key (401). Fix the key, then requeue this row`);
          refused.stopRetrying = true;
          throw refused;
        }
        let detail = '';
        try { detail = String(JSON.parse(text)?.reason ?? ''); } catch { /* the body is not JSON */ }
        throw new Error(`${row.consumerSystem} responded ${response.status}${detail ? `: ${detail}` : ''}`);
      }
      // EB17: a term snapshot gets a reply (success with the term ID and counts, or a failure with a reason). It is stored;
      // a failure reply is retried like any failed push.
      let reply = null;
      if (row.entityType === SNAPSHOT_ENTITY_TYPE) {
        let parsed = null;
        try { parsed = text ? JSON.parse(text) : null; } catch { /* a reply that is not JSON is stored as nothing */ }
        const verdict = interpretReply(parsed);
        reply = verdict.reply;
        if (!verdict.ok) {
          const failure = new Error(`SMS rejected the snapshot: ${verdict.reason}`);
          failure.reply = verdict.reply;
          throw failure;
        }
      }
      // Only rows still waiting are marked SENT: an acknowledgment that raced ahead stays ACKNOWLEDGED.
      await repo
        .createQueryBuilder()
        .update()
        .set({
          status: 'SENT',
          attempts: () => 'attempts + 1',
          lastAttemptAt: attemptAt,
          lastSyncedAt: attemptAt,
          lastError: null,
          reply,
        })
        .where("sync_id = :id AND status IN ('PENDING', 'FAILED')", { id: row.syncId })
        .execute();
      sent += 1;
    } catch (err) {
      await repo
        .createQueryBuilder()
        .update()
        .set({
          status: 'FAILED',
          attempts: err.stopRetrying ? maxAttempts : () => 'attempts + 1',
          lastAttemptAt: attemptAt,
          lastError: String(err.message).slice(0, 500),
          ...(err.reply ? { reply: err.reply } : {}),
          nextAttemptAt: new Date(attemptAt.getTime() + retryIntervalMs),
        })
        .where("sync_id = :id AND status IN ('PENDING', 'FAILED')", { id: row.syncId })
        .execute();
      failed += 1;
    }
    });
  }
  return { sent, failed };
}

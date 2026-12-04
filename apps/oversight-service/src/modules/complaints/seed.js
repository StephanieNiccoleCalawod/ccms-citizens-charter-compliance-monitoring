import { createHash, randomUUID } from 'node:crypto';
import { fromManila, toManilaDate } from 'ccms-shared';
import { makeReference } from './complaints.js';

const hash = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
async function recordAudit(m, event) {
  await m.query(`INSERT INTO audit_log(audit_id,actor_user_id,actor_role,action,entity_type,entity_id,entity_name,after_value,occurred_at)
    VALUES($1,$2,$3,$4,'historical_import',$5,'Historical records import',$6,now())`,
  [randomUUID(), event.actor.id, event.actor.role, event.action, event.entityId, JSON.stringify(event.after)]);
}
export const COMPLAINT_OFFICES = { REG: 6, ADMREG: 6, OSAS: 3, ACAD: 3, ADMIN: 3, ACCT: 2, LIB: 1, OSFA: 0 };
export const COMPLAINT_CATEGORIES = { DELAYED_SERVICE: 10, NOT_ATTENDED: 3, ADDITIONAL_REQUIREMENTS: 3, NO_WRITTEN_NOTICE: 2, ADDITIONAL_COSTS: 1, NO_OFFICIAL_RECEIPT: 1, REFUSAL_TO_ACCEPT: 1, OTHER: 3 };
const MONTHS = [['2026-01-05', '2026-06-30', 5], ['2026-07-01', '2026-07-31', 2], ['2026-08-01', '2026-08-31', 4], ['2026-09-01', '2026-09-30', 2], ['2026-10-01', '2026-10-31', 5], ['2026-11-04', '2026-11-06', 1], ['2026-11-07', '2026-11-30', 4], ['2026-12-01', '2026-12-31', 1]];
const TEXT = {
  DELAYED_SERVICE: 'The processing of my document went past the time posted on the Charter and no one told me about the delay.',
  NOT_ATTENDED: 'I was at the office before 4:30 PM but was told to come back tomorrow.',
  ADDITIONAL_REQUIREMENTS: 'I was asked to bring two more ID pictures that are not part of the posted requirements.',
  NO_WRITTEN_NOTICE: 'My request was not approved and I was not given anything in writing explaining why.',
  ADDITIONAL_COSTS: 'I was asked to pay an extra fee for the certification that is not listed in the Charter.',
  NO_OFFICIAL_RECEIPT: 'I paid for my document but was not given an official receipt.',
  REFUSAL_TO_ACCEPT: 'My application was complete but the staff refused to accept it and told me to come back next week.',
  OTHER: 'The signs on where to submit requirements are confusing; I was sent to three different windows.',
};
const REPLY = {
  DELAYED_SERVICE: 'We apologize for the delay. Your document is now ready for release. We have reviewed our process to avoid this in the future.',
  NOT_ATTENDED: 'Thank you for your feedback. The office has reminded all staff of the posted office hours, including the no-noon-break policy.',
  ADDITIONAL_REQUIREMENTS: "We have checked your concern. The extra requirement has been removed and the staff were reminded to follow the Citizen's Charter.",
  NO_WRITTEN_NOTICE: 'A written notice explaining the decision has been prepared. You may claim it at the office or ask for a copy by email.',
  ADDITIONAL_COSTS: "The extra amount has been refunded. Only the fees listed in the Citizen's Charter will be collected.",
  NO_OFFICIAL_RECEIPT: 'An official receipt has been issued for your payment. We apologize for the oversight.',
  REFUSAL_TO_ACCEPT: 'Your application has been accepted and is now being processed.',
  OTHER: 'Thank you for pointing this out. New signs and a queue display have been put in place.',
};
const keyOf = (t) => t.office_code.replace('PUP-', '');
const allowed = (category, office) => category === 'ADDITIONAL_REQUIREMENTS' ? ['REG', 'ADMREG', 'ACAD'].includes(office) : category === 'NO_WRITTEN_NOTICE' ? ['ACAD', 'ADMREG'].includes(office) : ['ADDITIONAL_COSTS', 'NO_OFFICIAL_RECEIPT'].includes(category) ? office === 'ACCT' : true;

/** Plan from Core's effective office calendar and real seeded completed rows. Fails instead of relaxing a quota. */
export async function planComplaints({ transactions, offices, heads, calendar, core, now, batch1, batch2, batch2From = '2026-11-07' }) {
  const asOf = new Date(now); const today = toManilaDate(asOf);
  const budgets = { ...COMPLAINT_OFFICES }; const months = MONTHS.map(([from, to, n]) => ({ from, to: to > today ? today : to, n }));
  const days = (office) => [...(calendar.get(offices[office])?.entries() ?? [])]
    .filter(([, windows]) => windows.some((w) => Math.max(480, w.open) < Math.min(1020, w.close)))
    .map(([date]) => date).sort();
  const inMonth = (d, m) => d >= m.from && d <= m.to;
  const created = (office, date) => {
    const window = calendar.get(offices[office]).get(date).find((w) => Math.max(480, w.open) < Math.min(1020, w.close));
    if (!window) throw new Error(`No 08:00-17:00 working interval for ${office} ${date}`);
    const minute = Math.max(540, window.open) < Math.min(1020, window.close) ? Math.max(540, window.open) : Math.max(480, window.open);
    return fromManila(date, `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`).toISOString();
  };
  const candidates = [];
  for (const t of transactions.filter((t) => t.status === 'COMPLETED' && t.is_compliant === false).sort((a, b) => a.tracking_no.localeCompare(b.tracking_no))) {
    const office = keyOf(t); if (!budgets[office] || office === 'ACCT') continue; // Both ACCT slots are required by the cost/receipt categories.
    const next = days(office).filter((d) => d > toManilaDate(t.ended_at)).slice(0, 5);
    for (const date of next) {
      const mi = months.findIndex((m) => inMonth(date, m));
      if (mi < 0 || new Date(created(office, date)) > asOf) continue;
      candidates.push({ office, date, mi, tracking_no: t.tracking_no, source_run_id: t.run_id,
        chronic: t.service_code === 'PUP-ADMREG-ACC-003', rush: ['PUP-REG-CRD-005', 'PUP-REG-CRD-002'].includes(t.service_code) && toManilaDate(t.started_at) >= '2026-10-12' && toManilaDate(t.started_at) <= '2026-10-23' });
    }
  }
  const selected = []; const used = new Set();
  const requirements = ['chronic', 'chronic', 'chronic', 'rush', 'rush', null, null, null, null, null];
  let attempts = 0;
  const choose = (i) => {
    if (i === 10) return true;
    if (++attempts > 100000) return false;
    for (const c of candidates) {
      if (requirements[i] && !c[requirements[i]] || !budgets[c.office] || !months[c.mi].n || used.has(c.tracking_no)) continue;
      selected.push({ ...c, category: 'DELAYED_SERVICE' }); used.add(c.tracking_no); budgets[c.office]--; months[c.mi].n--;
      if (choose(i + 1)) return true;
      selected.pop(); used.delete(c.tracking_no); budgets[c.office]++; months[c.mi].n++;
    }
    return false;
  };
  if (!choose(0)) throw new Error('Cannot satisfy delayed complaint links/month/office quotas; PM must review');
  const categories = Object.entries(COMPLAINT_CATEGORIES).filter(([k]) => k !== 'DELAYED_SERVICE').sort(([a], [b]) => ['ADDITIONAL_COSTS', 'NO_OFFICIAL_RECEIPT', 'NO_WRITTEN_NOTICE', 'ADDITIONAL_REQUIREMENTS'].indexOf(b) - ['ADDITIONAL_COSTS', 'NO_OFFICIAL_RECEIPT', 'NO_WRITTEN_NOTICE', 'ADDITIONAL_REQUIREMENTS'].indexOf(a)).flatMap(([k, n]) => Array(n).fill(k));
  const fill = (i) => {
    if (i === categories.length) return true;
    const category = categories[i];
    for (const office of Object.keys(budgets)) {
      if (!budgets[office] || !allowed(category, office)) continue;
      for (let mi = 0; mi < months.length; mi++) {
        const m = months[mi]; if (!m.n) continue;
        const options = days(office).filter((d) => inMonth(d, m) && new Date(created(office, d)) <= asOf);
        // Spread the November recent cases so one received case can be overdue and one December case still in time.
        const date = options[Math.min(options.length - 1, Math.floor(options.length * (m.n === 4 ? 0.1 : m.n === 3 ? 0.3 : m.n === 2 ? 0.5 : 0.7)))];
        if (!date) continue;
        selected.push({ office, date, mi, category, tracking_no: null, source_run_id: date < batch2From ? batch1 : batch2 }); budgets[office]--; m.n--;
        if (fill(i + 1)) return true;
        selected.pop(); budgets[office]++; m.n++;
      }
    }
    return false;
  };
  if (!fill(0)) throw new Error('Cannot satisfy complaint category/month/office quotas');
  selected.sort((a, b) => a.date.localeCompare(b.date) || a.office.localeCompare(b.office));
  const recent = selected.filter((r) => asOf - new Date(created(r.office, r.date)) <= 30 * 86_400_000);
  if (recent.length !== 6) throw new Error(`Complaint age/month conflict: ${recent.length} recent cases, expected 6. Stop for PM.`);
  const rows = [];
  let late = 0;
  for (const r of selected) {
    const start = created(r.office, r.date); const head = heads[r.office]; if (!head) throw new Error(`No unique Office Head for ${r.office}`);
    const due = new Date(await core.deadline({ start: new Date(start), workingDays: 5, officeId: offices[r.office] })).toISOString();
    const ri = recent.indexOf(r); const status = ri < 0 || ri < 2 ? 'RESOLVED' : ri < 4 ? 'ACKNOWLEDGED' : 'RECEIVED';
    const resolved = status === 'RESOLVED' ? new Date(await core.deadline({ start: new Date(start), workingDays: late++ < 4 ? 6 : 3, officeId: offices[r.office] })).toISOString() : null;
    if (resolved && new Date(resolved) > asOf) throw new Error('Complaint handling would occur after the run time');
    rows.push({ source_run_id: r.source_run_id, office_id: offices[r.office], category: r.category, tracking_no: r.tracking_no,
      description: TEXT[r.category], created_at: start, due_at: due, status,
      acknowledged_at: status === 'RECEIVED' ? null : start, acknowledged_by: status === 'RECEIVED' ? null : head,
      resolved_at: resolved, resolved_by: resolved ? head : null, reply: resolved ? REPLY[r.category] : null });
  }
  const overdue = rows.filter((r) => r.status === 'RECEIVED' && new Date(r.due_at) < asOf).length;
  if (overdue !== 1) throw new Error(`Complaint schedule has ${overdue} overdue received cases; expected 1. Stop for PM.`);
  return { rows, digest: hash(rows) };
}

export async function writeComplaints(ds, { rows, expectedDigest, operator, backups }) {
  if (hash(rows) !== expectedDigest) throw new Error('Complaint dry-run digest changed');
  return ds.transaction(async (m) => {
    await m.query('SELECT pg_advisory_xact_lock(43436, 701)');
    const runs = [];
    for (const source of [...new Set(rows.map((r) => r.source_run_id))]) {
      const existing = await m.query("SELECT 1 FROM seed_enrichment_runs WHERE source_run_id=$1 AND kind='COMPLAINTS' AND removed_at IS NULL", [source]);
      if (existing.length) throw new Error('Complaints already seeded for this source batch');
      const runId = randomUUID(); const group = rows.filter((r) => r.source_run_id === source);
      await m.query("INSERT INTO seed_enrichment_runs(run_id,source_run_id,operator_id,kind,plan_digest,counts) VALUES($1,$2,$3,'COMPLAINTS',$4,$5)", [runId, source, operator.id, expectedDigest, JSON.stringify({ inserted: group.length })]);
      for (const row of group) {
        const id = randomUUID();
        await m.query(`INSERT INTO complaints(complaint_id,reference,office_id,category,description,tracking_no,status,created_at,due_at,acknowledged_at,acknowledged_by,resolved_at,resolved_by,reply,complainant_name,complainant_email,dedupe_key)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,NULL,NULL,NULL)`,
        [id, makeReference(new Date(row.created_at)), row.office_id, row.category, row.description, row.tracking_no, row.status, row.created_at, row.due_at, row.acknowledged_at, row.acknowledged_by, row.resolved_at, row.resolved_by, row.reply]);
        await m.query('INSERT INTO seeded_complaints(complaint_id,run_id) VALUES($1,$2)', [id, runId]);
      }
      await recordAudit(m, { actor: operator, action: 'HISTORICAL_COMPLAINTS_SEEDED', entityType: 'historical_import', entityId: runId,
        after: { run_id: runId, source_run_id: source, inserted: group.length, plan_digest: expectedDigest, backups }, mode: 'direct' });
      runs.push({ runId, sourceRun: source, inserted: group.length });
    }
    return runs;
  });
}

export async function removeComplaintsRun(ds, { runId, operator, backups }) {
  return ds.transaction(async (m) => {
    await m.query('SELECT pg_advisory_xact_lock(43436, 701)');
    const [run] = await m.query("SELECT * FROM seed_enrichment_runs WHERE run_id=$1 AND kind='COMPLAINTS' AND removed_at IS NULL FOR UPDATE", [runId]);
    if (!run) throw new Error('Unknown or removed complaint enrichment run');
    const deleted = await m.query('DELETE FROM seeded_complaints WHERE run_id=$1 RETURNING complaint_id', [runId]);
    const ids = (Array.isArray(deleted[0]) ? deleted[0] : deleted).map((r) => r.complaint_id);
    await m.query('DELETE FROM complaints WHERE complaint_id=ANY($1::uuid[])', [ids]);
    await m.query('UPDATE seed_enrichment_runs SET removed_at=now() WHERE run_id=$1', [runId]);
    await recordAudit(m, { actor: operator, action: 'HISTORICAL_COMPLAINTS_REMOVED', entityType: 'historical_import', entityId: runId, after: { removed: ids.length, backups }, mode: 'direct' });
    return { removed: ids.length };
  });
}

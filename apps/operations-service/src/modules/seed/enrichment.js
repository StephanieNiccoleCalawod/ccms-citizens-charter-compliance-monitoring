import { randomUUID } from 'node:crypto';
import { recordAudit } from 'ccms-shared';
import { newRatingCode } from '../ratings/ratings.js';
import { apportion, createRandom, sha256 } from './random.js';
import { SEED_LOCK, SeedWriteError, storedDigest } from './writer.js';

export const enrichmentDigest = (rows) => sha256(JSON.stringify(rows));
const rowsOf = (r) => Array.isArray(r[0]) ? r[0] : r;

/** Never overwrites live ratings or reissues a used code. Each source batch has its own enrichment run. */
export function planRatings(transactions, { seed, now }) {
  const rows = transactions.filter((t) => t.status === 'COMPLETED' && !t.rating_id)
    .sort((a, b) => a.tracking_no.localeCompare(b.tracking_no));
  const random = createRandom(seed, 'ratings');
  const chosen = new Set(random.shuffle(rows).slice(0, Math.round(rows.length * 0.4)).map((t) => t.transaction_id));
  const chronic = rows.filter((t) => t.service_code === 'PUP-ADMREG-ACC-003');
  for (const t of chronic.slice(0, 10)) chosen.add(t.transaction_id);
  // Keep the overall response quota after reserving the R1 minimum.
  for (const t of random.shuffle(rows.filter((t) => !chronic.includes(t)))) {
    if (chosen.size <= Math.round(rows.length * 0.4)) break;
    chosen.delete(t.transaction_id);
  }
  const stars = new Map();
  for (const [late, distribution] of [[false, { 5: 55, 4: 30, 3: 10, 2: 3, 1: 2 }], [true, { 5: 15, 4: 30, 3: 30, 2: 15, 1: 10 }]]) {
    const pool = random.shuffle(rows.filter((t) => chosen.has(t.transaction_id) && (t.is_compliant === false) === late));
    const values = random.shuffle([...apportion(pool.length, distribution)].flatMap(([star, n]) => Array(n).fill(Number(star))));
    pool.forEach((t, i) => stars.set(t.transaction_id, values[i]));
  }
  return rows.map((t) => {
    const completed = new Date(t.ended_at).getTime();
    const latest = Math.min(completed + 3 * 86_400_000, new Date(now).getTime());
    if (latest < completed + 300_000) throw new SeedWriteError('A rating cannot be filed five minutes after completion before the run time');
    let star = chosen.has(t.transaction_id) ? stars.get(t.transaction_id) : null;
    if (star !== null && t.service_code === 'PUP-ADMREG-ACC-003') star = 2;
    if (star !== null && ['PUP-OSFA', 'PUP-LIB'].includes(t.office_code)) star = 5;
    return { transaction_id: t.transaction_id, office_id: t.office_id, service_id: t.service_id,
      service_code: t.service_code, service_name: t.service_name, issued_at: new Date(t.ended_at).toISOString(),
      stars: star, rated_at: star === null ? null : new Date(completed + 300_000 + Math.floor(random.next() * (latest - completed - 300_000))).toISOString() };
  });
}

export function summarizeRatings(rows) {
  const groups = new Map();
  for (const r of rows) {
    if (!groups.has(r.service_code)) groups.set(r.service_code, []);
    if (r.stars !== null) groups.get(r.service_code).push(r.stars);
  }
  return { codes: rows.length, rated: rows.filter((r) => r.stars !== null).length,
    services: Object.fromEntries([...groups].map(([code, values]) => [code, { rated: values.length, average: values.length ? values.reduce((a, b) => a + b, 0) / values.length : null }])) };
}

export async function writeRatings(ds, { sourceRun, rows, operator, backups, expectedDigest, baselineDigest }) {
  if (enrichmentDigest(rows) !== expectedDigest) throw new SeedWriteError('Ratings dry-run digest changed');
  return ds.transaction(async (m) => {
    await m.query('SELECT pg_advisory_xact_lock($1, $2)', SEED_LOCK);
    if (baselineDigest && (await storedDigest(m, { run: sourceRun })).digest !== baselineDigest) throw new SeedWriteError('Source batch digest changed');
    const [source] = await m.query("SELECT mode FROM seed_runs WHERE run_id = $1", [sourceRun]);
    if (!source || !['IMPORT', 'APPEND'].includes(source.mode)) throw new SeedWriteError('Unknown source batch');
    const current = await m.query(`SELECT t.* FROM transactions t JOIN seeded_transactions s USING(transaction_id)
      LEFT JOIN service_ratings r USING(transaction_id) WHERE s.run_id = $1 AND s.removed_at IS NULL AND t.status = 'COMPLETED' AND r.rating_id IS NULL
      ORDER BY t.tracking_no FOR UPDATE OF t`, [sourceRun]);
    if (JSON.stringify(current.map((r) => r.transaction_id)) !== JSON.stringify(rows.map((r) => r.transaction_id))) throw new SeedWriteError('Ratings input changed; rerun the dry run');
    for (let i = 0; i < current.length; i++) {
      const t = current[i]; const r = rows[i];
      if (['office_id', 'service_id', 'service_code', 'service_name'].some((k) => t[k] !== r[k]) || new Date(t.ended_at).toISOString() !== r.issued_at) throw new SeedWriteError('Rating source snapshots changed; rerun the dry run');
    }
    const runId = randomUUID(); const counts = summarizeRatings(rows);
    await m.query("INSERT INTO seed_enrichment_runs(run_id,source_run_id,operator_id,kind,plan_digest,counts) VALUES($1,$2,$3,'RATINGS',$4,$5)", [runId, sourceRun, operator.id, expectedDigest, JSON.stringify(counts)]);
    for (const row of rows) {
      const id = randomUUID();
      await m.query(`INSERT INTO service_ratings(rating_id,transaction_id,rating_code,office_id,service_id,service_code,service_name,issued_at,stars,rated_at)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`, [id, row.transaction_id, newRatingCode(), row.office_id, row.service_id, row.service_code, row.service_name, row.issued_at, row.stars, row.rated_at]);
      await m.query('INSERT INTO seeded_ratings(rating_id,run_id) VALUES($1,$2)', [id, runId]);
    }
    await recordAudit(m, { actor: operator, action: 'HISTORICAL_RATINGS_SEEDED', entityType: 'historical_import', entityId: runId,
      after: { run_id: runId, source_run_id: sourceRun, codes: counts.codes, rated: counts.rated, plan_digest: expectedDigest, backups } });
    return { runId, counts };
  });
}

export async function removeRatingsRun(ds, { runId, operator, backups }) {
  return ds.transaction(async (m) => {
    await m.query('SELECT pg_advisory_xact_lock($1, $2)', SEED_LOCK);
    const [run] = await m.query("SELECT * FROM seed_enrichment_runs WHERE run_id=$1 AND kind='RATINGS' AND removed_at IS NULL FOR UPDATE", [runId]);
    if (!run) throw new SeedWriteError('Unknown or removed ratings enrichment run');
    const ids = rowsOf(await m.query('DELETE FROM seeded_ratings WHERE run_id=$1 RETURNING rating_id', [runId])).map((r) => r.rating_id);
    await m.query('DELETE FROM service_ratings WHERE rating_id=ANY($1::uuid[])', [ids]);
    await m.query('UPDATE seed_enrichment_runs SET removed_at=now() WHERE run_id=$1', [runId]);
    await recordAudit(m, { actor: operator, action: 'HISTORICAL_RATINGS_REMOVED', entityType: 'historical_import', entityId: runId, after: { removed: ids.length, backups } });
    return { removed: ids.length };
  });
}

export function planNameUpdates(transactions, accounts) {
  const names = new Map([...accounts.values()].flat().map((a) => [a.id, a.name]));
  const rows = [...transactions].sort((a, b) => a.transaction_id.localeCompare(b.transaction_id));
  return rows.filter((t) => names.has(t.started_by) && names.get(t.started_by) !== t.started_by_name)
    .map((t) => ({ transaction_id: t.transaction_id, before: t.started_by_name, after: names.get(t.started_by) }));
}

/** D5 changes only seeded name snapshots; its ledger retains the exact per-row before/after for review. */
export async function writeNameUpdates(ds, { sourceRun, rows, expectedDigest, operator, backups, baselineDigest }) {
  if (enrichmentDigest(rows) !== expectedDigest) throw new SeedWriteError('D5 dry-run digest changed');
  return ds.transaction(async (m) => {
    await m.query('SELECT pg_advisory_xact_lock($1,$2)', SEED_LOCK);
    const beforeBusiness = await storedDigest(m, { run: sourceRun });
    if (baselineDigest && beforeBusiness.digest !== baselineDigest) throw new SeedWriteError('D5 source business digest changed');
    const runId = randomUUID();
    for (const r of rows) {
      const result = await m.query(`UPDATE transactions t SET started_by_name=$3 FROM seeded_transactions s
        WHERE s.transaction_id=t.transaction_id AND s.run_id=$4 AND s.removed_at IS NULL
        AND t.transaction_id=$1 AND t.started_by_name IS NOT DISTINCT FROM $2 RETURNING t.transaction_id`, [r.transaction_id, r.before, r.after, sourceRun]);
      const changed = Array.isArray(result[0]) ? result[0].length : result.length;
      if (changed !== 1) throw new SeedWriteError('D5 source names/ownership changed; nothing committed');
    }
    const afterBusiness = await storedDigest(m, { run: sourceRun });
    if (beforeBusiness.digest !== afterBusiness.digest) throw new SeedWriteError('D5 changed business fields unexpectedly');
    const counts = { changed: rows.length, business_digest: beforeBusiness.digest, before_names_digest: enrichmentDigest(rows.map((r) => [r.transaction_id, r.before])),
      after_names_digest: enrichmentDigest(rows.map((r) => [r.transaction_id, r.after])), updates: rows };
    await m.query("INSERT INTO seed_enrichment_runs(run_id,source_run_id,operator_id,kind,plan_digest,counts) VALUES($1,$2,$3,'NAMES',$4,$5)", [runId, sourceRun, operator.id, expectedDigest, JSON.stringify(counts)]);
    const summary = { ...counts }; delete summary.updates;
    await recordAudit(m, { actor: operator, action: 'HISTORICAL_NAMES_UPDATED', entityType: 'historical_import', entityId: runId,
      after: { source_run_id: sourceRun, ...summary, backups } });
    return { runId, ...summary };
  });
}

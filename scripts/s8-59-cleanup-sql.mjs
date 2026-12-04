// SQL is generated in memory only. Callers must verify targets/backups and rehearse first.
const tables = {
  transactions: { key: 'transaction_id', fields: { started_by_name: 'text', cancel_reason: 'text', backdate_reason: 'text', hold_reason: 'text', disapproval_reason: 'text', registry_miss_note: 'text' } },
  // Registry updates are deliberately excluded, including stale plans from the old cleaner.
  complaints: { key: 'complaint_id', fields: { complainant_name: 'text', description: 'text', reply: 'text' } },
  audit_log: { key: 'audit_id', fields: { entity_name: 'text', before_value: 'jsonb', after_value: 'jsonb' } },
  audit_outbox: { key: 'audit_id', fields: { payload: 'jsonb', last_error: 'text' } },
};
const literal = x => `'${String(x).replaceAll("'", "''")}'`;
export function cleanupStatements(plan, { rehearsal = false } = {}) {
  for (const p of plan) {
    if (!tables[p.table] || p.key !== tables[p.table].key || !/^[a-f0-9]{32}$/.test(p.row_hash) || Object.keys(p.patch).some(k => !(k in tables[p.table].fields))) throw Error('Unexpected cleanup field or hash');
  }
  const changed = [...new Set(plan.map(p => p.table))];
  const sql = ["SET LOCAL lock_timeout = '5s'", "SET LOCAL statement_timeout = '60s'", 'CREATE TEMP TABLE s859_plan (table_name text, id text, row_hash text, patch jsonb, PRIMARY KEY(table_name,id)) ON COMMIT DROP'];
  // Bound statement size, and never interpolate identifiers from the data.
  for (let i = 0; i < plan.length; i += 250) sql.push(`INSERT INTO s859_plan SELECT x.table_name,x.id,x.row_hash,x.patch FROM jsonb_to_recordset(${literal(JSON.stringify(plan.slice(i, i + 250).map(p => ({ table_name: p.table, id: p.id, row_hash: p.row_hash, patch: p.patch }))))}::jsonb) AS x(table_name text,id text,row_hash text,patch jsonb)`);
  sql.push('CREATE TEMP TABLE s859_integrity (table_name text PRIMARY KEY, digest text) ON COMMIT DROP');
  for (const table of changed) {
    const { key, fields } = tables[table];
    const count = plan.filter(p => p.table === table).length;
    const removed = `ARRAY[${Object.keys(fields).map(literal).join(',')}]::text[]`;
    const digest = `md5(string_agg(md5((to_jsonb(t) - ${removed})::text), '' ORDER BY ${key}))`;
    sql.push(`LOCK TABLE ${table} IN SHARE ROW EXCLUSIVE MODE`);
    sql.push(`INSERT INTO s859_integrity SELECT ${literal(table)}, ${digest} FROM ${table} t`);
    const hash = rehearsal ? 't.row_hash' : 'md5(to_jsonb(t)::text)';
    sql.push(`DO $$ BEGIN IF (SELECT count(*) FROM ${table} t JOIN s859_plan p ON p.table_name=${literal(table)} AND t.${key}::text=p.id AND ${hash}=p.row_hash) <> ${count} THEN RAISE EXCEPTION 'S8-59 stale cleanup plan; no changes committed'; END IF; END; $$`);
    const assignments = Object.entries(fields).map(([k, type]) => `${k}=CASE WHEN p.patch ? ${literal(k)} THEN p.patch ${type === 'jsonb' ? '->' : '->>'} ${literal(k)} ELSE t.${k} END`).join(',');
    sql.push(`DO $$ DECLARE affected integer; BEGIN UPDATE ${table} t SET ${assignments} FROM s859_plan p WHERE p.table_name=${literal(table)} AND t.${key}::text=p.id AND ${hash}=p.row_hash; GET DIAGNOSTICS affected=ROW_COUNT; IF affected <> ${count} THEN RAISE EXCEPTION 'S8-59 affected count mismatch'; END IF; END; $$`);
    sql.push(`DO $$ BEGIN IF (SELECT ${digest} FROM ${table} t) IS DISTINCT FROM (SELECT digest FROM s859_integrity WHERE table_name=${literal(table)}) THEN RAISE EXCEPTION 'S8-59 protected data changed'; END IF; END; $$`);
  }
  sql.push('SELECT table_name,count(*)::integer AS changed FROM s859_plan GROUP BY table_name ORDER BY table_name');
  return sql;
}

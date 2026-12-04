// Pure, count-only planning for the authorized S8-59 data cleanup.
// No credentials, names, or executable production targets are persisted here.
export const EXCEPTION = 'b5d94035-e8b7-428e-8229-d050972b31ee';
const prose = /^(description|reply|message|body|subject|reason|.*_reason|.*_note|last_error|error_message)$/;
const nameKeys = /^(full_name|fullName|started_by_name|ended_by_name|published_by_name|actor_name|person_name|complainant_name|citizen_name|third_party_name)$/;
const skip = /^(.*email.*|.*_id|.*Id|.*_code|.*_url|.*_key|service_name|office_name|tracking_no|student_number|client_reference|account_id)$/i;
const escaped = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function makeSanitizer({ identity, transactions = [], complaints = [], audits = [] }) {
  const current = new Map(identity.map(r => [r.account_id, r.full_name]));
  if (!current.has(EXCEPTION) || [...current.values()].some(n => typeof n !== 'string' || !n.trim())) throw Error('Identity mapping incomplete');
  const aliases = new Map(), protectedNames = new Set([current.get(EXCEPTION)]);
  function add(old, replacement, id) {
    if (typeof old !== 'string' || !old.trim()) return;
    if (id === EXCEPTION) { protectedNames.add(old); return; }
    if (old === replacement) return;
    if (aliases.has(old) && aliases.get(old) !== replacement) aliases.set(old, 'Staff member');
    else aliases.set(old, replacement);
  }
  for (const r of transactions) add(r.started_by_name, current.get(r.started_by) || 'Staff member', r.started_by);
  // Registry identities are maintained by reviewed registry imports, never generic name cleanup.
  for (const r of complaints) add(r.complainant_name, 'Citizen');
  for (const r of audits) {
    if (r.entity_type !== 'account') continue;
    add(r.entity_name, current.get(r.entity_id) || 'Staff member', r.entity_id);
    for (const v of [r.before_value, r.after_value]) if (v?.full_name) add(v.full_name, current.get(v.account_id || r.entity_id) || 'Staff member', v.account_id || r.entity_id);
  }
  // Approved current names, placeholders and the exception must survive repeat runs.
  for (const n of [...current.values(), ...protectedNames, 'Citizen', 'Staff member', 'Third party']) aliases.delete(n);
  const replacements = [...aliases].sort(([a], [b]) => b.length - a.length);
  const protectedText = /(?:https?:\/\/\S+|[^\s<>"']+@[^\s<>"']+)/g;
  function text(value) {
    if (typeof value !== 'string') return value;
    // Replace simultaneously: replacement names cannot become the input of another rule.
    const saved = [];
    let output = value.replace(protectedText, token => `\u0000${saved.push(token) - 1}\u0000`);
    if (replacements.length) {
      const pattern = new RegExp(`(?<![\\p{L}\\p{N}_])(?:${replacements.map(([a]) => escaped(a)).join('|')})(?![\\p{L}\\p{N}_])`, 'gu');
      output = output.replace(pattern, old => aliases.get(old));
    }
    return output.replace(/\u0000(\d+)\u0000/g, (_, n) => saved[Number(n)]);
  }
  function json(value, accountId) {
    if (Array.isArray(value)) return value.map(x => json(x, accountId));
    if (!value || typeof value !== 'object') return value;
    const id = value.account_id || value.accountId || accountId;
    return Object.fromEntries(Object.entries(value).map(([key, v]) => {
      if (nameKeys.test(key) && typeof v === 'string' && v.trim()) {
        const linked = key === 'started_by_name' ? value.started_by : key === 'ended_by_name' ? value.ended_by : key === 'published_by_name' ? value.published_by : key === 'actor_name' ? value.actor_user_id : id;
        if (linked === EXCEPTION) return [key, v];
        const fallback = /complainant|citizen/.test(key) ? 'Citizen' : key === 'third_party_name' ? 'Third party' : 'Staff member';
        return [key, current.get(linked) || fallback];
      }
      if (key === 'entity_name' && value.entity_type === 'account' && typeof v === 'string') return [key, value.entity_id === EXCEPTION ? v : current.get(value.entity_id) || 'Staff member'];
      if (skip.test(key)) return [key, v];
      return [key, typeof v === 'string' && prose.test(key) ? text(v) : json(v, id)];
    }));
  }
  return { current, text, json };
}

export function planCleanup(data) {
  const sanitizer = makeSanitizer({ identity: data.identity, transactions: data.transactions, registry: data.registry, complaints: data.complaints, audits: data.audits });
  const plan = [];
  function add(table, key, row, proposed) {
    const patch = Object.fromEntries(Object.entries(proposed).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(row[k])));
    if (Object.keys(patch).length) plan.push({ table, key, id: row[key], row_hash: row.row_hash, patch });
  }
  for (const r of data.transactions) add('transactions', 'transaction_id', r, {
    started_by_name: r.started_by === EXCEPTION ? r.started_by_name : sanitizer.current.get(r.started_by) || (r.started_by_name ? 'Staff member' : r.started_by_name),
    ...Object.fromEntries(['cancel_reason', 'backdate_reason', 'hold_reason', 'disapproval_reason', 'registry_miss_note'].map(k => [k, sanitizer.text(r[k])])),
  });
  // Preserve all registry names, including the approved mock identities used for lookup.
  for (const r of data.complaints) add('complaints', 'complaint_id', r, { complainant_name: r.complainant_name?.trim() ? 'Citizen' : r.complainant_name, description: sanitizer.text(r.description), reply: sanitizer.text(r.reply) });
  for (const r of data.audits) {
    const id = r.entity_type === 'account' ? r.entity_id : undefined;
    add('audit_log', 'audit_id', r, { entity_name: id ? id === EXCEPTION ? r.entity_name : sanitizer.current.get(id) || 'Staff member' : r.entity_name, before_value: sanitizer.json(r.before_value, id), after_value: sanitizer.json(r.after_value, id) });
  }
  for (const r of data.outbox) add('audit_outbox', 'audit_id', r, { payload: sanitizer.json(r.payload), last_error: sanitizer.text(r.last_error) });
  for (const r of data.reports) add('reports', 'report_id', r, { published_by_name: r.published_by === EXCEPTION ? r.published_by_name : r.published_by_name ? sanitizer.current.get(r.published_by) || 'Staff member' : r.published_by_name });
  return { plan, counts: Object.fromEntries([...new Set(plan.map(x => x.table))].map(table => [table, plan.filter(x => x.table === table).length])) };
}

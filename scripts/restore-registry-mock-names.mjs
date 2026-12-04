// Builds a guarded, names-only restore transaction. The caller supplies verified mock sources and backup digests.
const literal = value => `'${String(value).replaceAll("'", "''")}'`;
export function buildRegistryRestoreStatements({ people, peopleDigest, importsDigest, auditId, sourceFiles }) {
  if (!Array.isArray(people) || !people.length || new Set(people.map(p=>p.student_number)).size !== people.length) throw Error('Invalid restore identities');
  if (!/^[a-f0-9]{32}$/.test(peopleDigest) || !/^[a-f0-9]{32}$/.test(importsDigest) || !/^[a-f0-9-]{36}$/.test(auditId)) throw Error('Missing backup digests or audit identity');
  for (const person of people) if (typeof person.student_number !== 'string' || !person.student_number || person.student_number.length>30 || typeof person.full_name!=='string' || !person.full_name.trim() || person.full_name.length>200 || person.full_name==='Citizen') throw Error('Invalid mock name');
  const count = people.length;
  const protectedDigest = "md5(string_agg((to_jsonb(p)-'full_name')::text,'' ORDER BY student_number))";
  const event = {audit_id:auditId,actor_user_id:null,actor_role:'system',action:'REGISTRY_MOCK_NAMES_RESTORED',entity_type:'registry_people',entity_id:'mock-registry-20261108',entity_name:null,office_id:null,before_value:{placeholder_names:count},after_value:{restored_names:count,source_files:sourceFiles},ip_address:null};
  return [
    "SET LOCAL lock_timeout='5s'", "SET LOCAL statement_timeout='60s'", "SET LOCAL timezone='UTC'",
    'LOCK TABLE registry_people, registry_imports IN SHARE ROW EXCLUSIVE MODE',
    `DO $$ BEGIN IF (SELECT md5(string_agg(to_jsonb(p)::text,'' ORDER BY student_number)) FROM registry_people p) IS DISTINCT FROM ${literal(peopleDigest)} OR (SELECT md5(string_agg(to_jsonb(i)::text,'' ORDER BY import_id)) FROM registry_imports i) IS DISTINCT FROM ${literal(importsDigest)} THEN RAISE EXCEPTION 'Registry changed after backup; restore cancelled'; END IF; END $$`,
    'CREATE TEMP TABLE registry_mock_restore(student_number text PRIMARY KEY, full_name text NOT NULL) ON COMMIT DROP',
    `INSERT INTO registry_mock_restore SELECT student_number,full_name FROM jsonb_to_recordset(${literal(JSON.stringify(people))}::jsonb) AS x(student_number text,full_name text)`,
    `CREATE TEMP TABLE registry_restore_guard ON COMMIT DROP AS SELECT ${protectedDigest} AS digest FROM registry_people p`,
    `DO $$ DECLARE changed integer; BEGIN UPDATE registry_people p SET full_name=s.full_name FROM registry_mock_restore s WHERE p.student_number=s.student_number AND p.full_name='Citizen'; GET DIAGNOSTICS changed=ROW_COUNT; IF changed<>${count} THEN RAISE EXCEPTION 'Unexpected restore count'; END IF; IF (SELECT ${protectedDigest} FROM registry_people p) IS DISTINCT FROM (SELECT digest FROM registry_restore_guard) THEN RAISE EXCEPTION 'Protected registry fields changed'; END IF; END $$`,
    `INSERT INTO audit_outbox(audit_id,payload) VALUES (${literal(auditId)}::uuid,${literal(JSON.stringify(event))}::jsonb || jsonb_build_object('occurred_at',clock_timestamp()))`,
    "SELECT count(*)::int AS total,count(DISTINCT full_name)::int AS distinct_names,count(*) FILTER(WHERE full_name='Citizen')::int AS placeholder_names FROM registry_people",
  ];
}

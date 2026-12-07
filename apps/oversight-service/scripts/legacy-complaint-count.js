// npm run complaints:legacy-count
//
// DEF-10 B, before release: how many REAL (not seeded) complaints still have an old 6-character reference, and how many of those are still
// open? Old references stay valid for a status lookup only, so an open one cannot show its reply on the status page; the PM decides how those
// replies are delivered. READ ONLY: it counts and prints counts only (never a reference, a name or an email) and changes nothing.
//
// Connection: DATABASE_ADMIN_URL (the schema owner; the runtime role cannot read seeded_complaints), else DATABASE_URL. Only the host and
// database name are printed. Run it on a copy first if you can.
import pg from 'pg';
import { describeDatabaseUrl } from 'ccms-shared';

const url = process.env.DATABASE_ADMIN_URL || process.env.DATABASE_URL;
if (!url) {
  console.error('Set DATABASE_ADMIN_URL (or DATABASE_URL).');
  process.exit(1);
}
const client = new pg.Client({ connectionString: url, ssl: /sslmode=require|neon\.tech/.test(url) ? { rejectUnauthorized: false } : undefined });
try {
  await client.connect();
  await client.query('SET default_transaction_read_only = on');
  const { rows: [counts] } = await client.query(
    `SELECT
       count(*)::int AS real_complaints,
       count(*) FILTER (WHERE char_length(c.reference) = 19)::int AS legacy_total,
       count(*) FILTER (WHERE char_length(c.reference) = 19 AND c.status <> 'RESOLVED')::int AS legacy_open,
       count(*) FILTER (WHERE char_length(c.reference) = 19 AND c.status = 'RESOLVED')::int AS legacy_resolved,
       count(*) FILTER (WHERE char_length(c.reference) = 19 AND c.status <> 'RESOLVED' AND c.complainant_email IS NOT NULL)::int AS legacy_open_with_email
     FROM complaints c
     WHERE NOT EXISTS (SELECT 1 FROM seeded_complaints s WHERE s.complaint_id = c.complaint_id)`);
  const where = describeDatabaseUrl(url);
  console.log(JSON.stringify({ host: where.host, database: where.database, ...counts }));
} catch (err) {
  console.error(err.message);
  process.exitCode = 1;
} finally {
  await client.end().catch(() => {});
}

-- Check if the grant exists and is active
SELECT 
  g.grant_id,
  g.account_id,
  a.full_name AS account_name,
  g.permission_key,
  g.status,
  g.ends_on,
  g.granted_at,
  r.request_id,
  r.reason,
  r.status AS request_status
FROM account_permission_grants g
JOIN accounts a ON a.account_id = g.account_id
JOIN access_requests r ON r.request_id = g.request_id
WHERE g.permission_key = 'REPORTS_PER_PERSON'
  AND g.status = 'ACTIVE'
ORDER BY g.granted_at DESC
LIMIT 10;

-- Check today's date in Manila timezone
SELECT 
  now() AS server_time,
  (now() AT TIME ZONE 'Asia/Manila') AS manila_time,
  (now() AT TIME ZONE 'Asia/Manila')::date AS manila_date;

-- Check if any grants are about to expire
SELECT * FROM account_permission_grants 
WHERE status = 'ACTIVE' 
  AND ends_on < (now() AT TIME ZONE 'Asia/Manila')::date + interval '7 days';

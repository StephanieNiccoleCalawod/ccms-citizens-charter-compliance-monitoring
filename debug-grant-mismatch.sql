-- Check the Office Staff user's office vs. the grant's office
SELECT 
  a.account_id,
  a.full_name,
  a.office_id AS account_office_id,
  o_account.office_name AS account_office_name,
  g.grant_id,
  g.permission_key,
  g.office_id AS grant_office_id,
  o_grant.office_name AS grant_office_name,
  g.ends_on,
  g.status,
  CASE 
    WHEN a.office_id = g.office_id THEN '✓ MATCH'
    ELSE '✗ MISMATCH'
  END AS office_match
FROM accounts a
JOIN account_permission_grants g ON g.account_id = a.account_id
LEFT JOIN offices o_account ON o_account.office_id = a.office_id
LEFT JOIN offices o_grant ON o_grant.office_id = g.office_id
WHERE g.permission_key = 'REPORTS_PER_PERSON'
  AND g.status = 'ACTIVE'
ORDER BY a.full_name, g.granted_at DESC;

-- Also check if ends_on is still valid
SELECT 
  'Today in Manila' AS label,
  (now() AT TIME ZONE 'Asia/Manila')::date AS manila_date;

SELECT 
  g.grant_id,
  a.full_name,
  g.permission_key,
  g.ends_on,
  g.status,
  CASE 
    WHEN g.ends_on >= (now() AT TIME ZONE 'Asia/Manila')::date THEN '✓ Still valid'
    ELSE '✗ Expired'
  END AS validity
FROM account_permission_grants g
JOIN accounts a ON a.account_id = g.account_id
WHERE g.permission_key = 'REPORTS_PER_PERSON'
  AND g.status = 'ACTIVE';

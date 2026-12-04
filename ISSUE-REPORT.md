# Bug Report: Intermittent Sidebar Issues

## Issue 1: Reports Menu Item Disappears Intermittently

### Description
The "Reports" menu item in the sidebar appears and disappears randomly for Office Staff users who have been granted `REPORTS_PER_PERSON` access permission.

### Steps to Reproduce
1. Super Admin grants "Reports per person" access to an Office Staff user (approved, expiry: Dec 31, 2029)
2. Office Staff logs in
3. Sometimes "Reports" appears in the sidebar, sometimes it doesn't
4. When it appears and user clicks it, they get "You do not have permission to do this" error

### Expected Behavior
- "Reports" should consistently appear in the sidebar after access is granted
- Clicking "Reports" should load the page without permission errors

### Actual Behavior
- "Reports" menu item appears/disappears unpredictably
- When accessible, user gets 403 Forbidden error on the Reports page

### Technical Details

**Frontend Check (Sidebar Visibility):**
```js
// File: apps/frontend/src/lib/ui/account.js
export function staffAccessFrom(me) {
  const on = (key) => (me?.what_i_can_do ?? []).some((item) => 
    item.switch_key === key && item.switch_on === true);
  
  const granted = (me?.extra_access ?? []).some((g) => 
    g.permission_key === 'REPORTS_PER_PERSON' || 
    g.permission_key === 'EXPORT_CSV');
  
  return { 
    reports: on('STAFF_VIEW_REPORTS') || granted,  // ← Should be true
    complaints: on('STAFF_VIEW_COMPLAINTS') 
  };
}
```

**Backend Check (Page Access):**
```js
// File: apps/oversight-service/src/lib/switches.js
export async function requireReportRead(user) {
  if (user.role === ROLES.OFFICE_STAFF && 
      (await hasGrant(user, 'REPORTS_PER_PERSON') || 
       await hasGrant(user, 'EXPORT_CSV'))) {
    return;  // ← Should pass but throws 403
  }
  await requireStaffSwitch(user, 'STAFF_VIEW_REPORTS');
}
```

### Root Cause Analysis

The issue occurs because:

1. **Frontend uses `/me` endpoint** which returns `extra_access` array
2. **Backend uses `/internal/account-grants`** with 10-second cache and office_id filtering
3. **Mismatch between grant office_id and user office_id** causes the filter to exclude the grant:

```js
// File: packages/ccms-shared/src/grants.js (createGrantGate)
const office = String(user.officeId ?? '').toLowerCase();
keys = new Set((body?.grants ?? [])
  .filter((g) => 
    isGrantable(g.permission_key) && 
    office && 
    String(g.office_id ?? '').toLowerCase() === office  // ← Filter fails
  )
  .map((g) => g.permission_key));
```

### Database Verification Queries

Run these to check the grant status:

```sql
-- Check office mismatch
SELECT 
  a.account_id,
  a.full_name,
  a.office_id AS account_office_id,
  o_account.office_name AS account_office_name,
  g.permission_key,
  g.office_id AS grant_office_id,
  o_grant.office_name AS grant_office_name,
  CASE 
    WHEN a.office_id = g.office_id THEN '✓ MATCH'
    ELSE '✗ MISMATCH'
  END AS office_match
FROM accounts a
JOIN account_permission_grants g ON g.account_id = a.account_id
LEFT JOIN offices o_account ON o_account.office_id = a.office_id
LEFT JOIN offices o_grant ON o_grant.office_id = g.office_id
WHERE g.permission_key = 'REPORTS_PER_PERSON'
  AND g.status = 'ACTIVE';

-- Check expiry
SELECT 
  g.grant_id,
  a.full_name,
  g.permission_key,
  g.ends_on,
  (now() AT TIME ZONE 'Asia/Manila')::date AS today,
  CASE 
    WHEN g.ends_on >= (now() AT TIME ZONE 'Asia/Manila')::date THEN '✓ Valid'
    ELSE '✗ Expired'
  END AS validity
FROM account_permission_grants g
JOIN accounts a ON a.account_id = g.account_id
WHERE g.permission_key = 'REPORTS_PER_PERSON'
  AND g.status = 'ACTIVE';
```

---

## Issue 2: "Chance of finishing late" Button Causes Sidebar Items to Disappear

### Description
When an Office Staff user clicks the "Chance of finishing late" menu item, some sidebar items (specifically "Reports") disappear.

### Steps to Reproduce
1. Log in as Office Staff user with "Reports per person" access granted
2. Observe that "Reports" appears in the sidebar
3. Click "Chance of finishing late" menu item
4. Navigate back or check sidebar
5. "Reports" menu item is now missing

### Expected Behavior
Sidebar navigation should remain stable regardless of which page is currently active. All granted menu items should persist.

### Actual Behavior
Clicking "Chance of finishing late" causes "Reports" (and possibly other conditional menu items) to disappear from the sidebar.

### Technical Details

**Sidebar Rendering:**
```js
// File: apps/frontend/src/components/layout/AppShell.js
const nav = appNavForRole(user.role, staffAccess).map((item) => 
  (item.href === '/' && item.label === 'Home' 
    ? { ...item, label: 'Dashboard' } 
    : item)
);
```

**Staff Access State:**
```js
// File: apps/frontend/src/components/layout/AppShell.js
const [staffAccess, setStaffAccess] = useState({}); // CC056

useEffect(() => {
  if (!staffRole) return undefined;
  let cancelled = false;
  getMe()
    .then((me) => !cancelled && setStaffAccess(staffAccessFrom(me)))
    .catch(() => {});
  return () => { cancelled = true; };
}, [staffRole, pathname]);  // ← Re-fetches on pathname change
```

**Navigation Array Construction:**
```js
// File: apps/frontend/src/lib/auth/permissions.js
export const reportsNav = (role, access = {}) => (
  REPORT_PAGE_ROLES.includes(role) || 
  (role === ROLES.OFFICE_STAFF && access.reports === true)  // ← Depends on staffAccess
) ? { section: 'Main', label: 'Reports', href: '/reports' } : null;
```

### Root Cause Analysis

The issue occurs because:

1. **`staffAccess` state re-fetches on every pathname change**
2. **Race condition:** When navigating to `/late-risk`, the useEffect triggers `getMe()` call
3. **If the backend call is slow or cached response is stale**, `staffAccess` temporarily becomes `{}` (empty)
4. **Sidebar re-renders with `access.reports = undefined`** → "Reports" disappears
5. **Eventually the API responds**, but user may have already noticed the flicker

### Potential Fixes

#### Option 1: Don't re-fetch staffAccess on every navigation
```js
// Only fetch once per session, not on every pathname change
useEffect(() => {
  if (!staffRole) return undefined;
  let cancelled = false;
  getMe()
    .then((me) => !cancelled && setStaffAccess(staffAccessFrom(me)))
    .catch(() => {});
  return () => { cancelled = true; };
}, [staffRole]); // Remove pathname dependency
```

#### Option 2: Preserve staffAccess during navigation
```js
// Don't reset to {} while loading
getMe()
  .then((me) => !cancelled && setStaffAccess(staffAccessFrom(me)))
  .catch(() => {}); // Don't clear on error, keep previous value
```

#### Option 3: Cache staffAccess in sessionStorage
```js
// Persist across navigations
const [staffAccess, setStaffAccess] = useState(() => {
  try {
    const cached = sessionStorage.getItem('staff_access');
    return cached ? JSON.parse(cached) : {};
  } catch {
    return {};
  }
});

useEffect(() => {
  if (!staffRole) return undefined;
  getMe().then((me) => {
    const access = staffAccessFrom(me);
    setStaffAccess(access);
    try {
      sessionStorage.setItem('staff_access', JSON.stringify(access));
    } catch {}
  });
}, [staffRole]);
```

---

## Recommended Solution

### For Issue 1 (Intermittent Appearance):

1. **Verify database integrity:**
   - Run the SQL queries above
   - Check if grant `office_id` matches user's `office_id`
   - Verify `ends_on` date is in the future

2. **If office_id mismatch:** Re-grant the permission
   ```sql
   -- Revoke incorrect grant
   UPDATE account_permission_grants 
   SET status = 'REVOKED', ended_at = now() 
   WHERE grant_id = '<grant_id>';
   
   -- Create new request with correct office
   -- (Use the UI to request and approve again)
   ```

3. **If expired:** Extend the expiry
   ```sql
   UPDATE account_permission_grants 
   SET ends_on = '2029-12-31' 
   WHERE grant_id = '<grant_id>' AND status = 'ACTIVE';
   ```

4. **Clear all caches:**
   - Restart oversight-service (clears 10s grant cache)
   - User logs out and back in (clears frontend session)

### For Issue 2 (Disappearing on Navigation):

**Apply Option 1 (Recommended):**

```js
// File: apps/frontend/src/components/layout/AppShell.js

// BEFORE:
useEffect(() => {
  if (!staffRole) return undefined;
  let cancelled = false;
  getMe().then((me) => !cancelled && setStaffAccess(staffAccessFrom(me))).catch(() => {});
  return () => { cancelled = true; };
}, [staffRole, pathname]); // ← Remove pathname dependency

// AFTER:
useEffect(() => {
  if (!staffRole) return undefined;
  let cancelled = false;
  getMe().then((me) => !cancelled && setStaffAccess(staffAccessFrom(me))).catch(() => {});
  return () => { cancelled = true; };
}, [staffRole]); // ← Only depends on staffRole, not pathname
```

This prevents unnecessary re-fetching of staff access permissions on every page navigation, eliminating the race condition that causes sidebar items to flicker.

---

## Testing Checklist

After implementing fixes:

- [ ] Office Staff can see "Reports" consistently after being granted access
- [ ] "Reports" menu item persists when navigating between pages
- [ ] Clicking "Chance of finishing late" does not affect sidebar visibility
- [ ] User can access Reports page without 403 errors
- [ ] Other conditional menu items (Complaints if granted) also persist
- [ ] Sign out/sign in correctly refreshes access permissions
- [ ] Grant expiration properly hides the menu item after expiry date

---

## Environment Details

- **System:** CCMS (Citizens Charter Compliance Monitoring System)
- **Framework:** Next.js 16.4.5, React 19.3.0
- **Database:** PostgreSQL
- **Services:** Identity Service, Oversight Service
- **User Role:** Office Staff
- **Permission:** REPORTS_PER_PERSON extra access grant

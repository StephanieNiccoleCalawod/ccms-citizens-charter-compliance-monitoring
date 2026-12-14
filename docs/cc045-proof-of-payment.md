# CC045: proof of payment (receipts)

Sprint 7 Wave 3. Spec: `CCCMS_SPRINT5-8_TECHNICAL_SPECIFICATIONS_11082026.md` §9.3 (receipts).

> **REV-02 (Dec 14, 2026):** this file used to be `docs/cc039-cc040-cc045-queue-and-receipts.md`. The queue number (CC039) and queue wait at Start (CC040) were removed with the Queue/Ticketing module, so their sections, migrations, rollout notes and QA steps are gone from here. Only the proof-of-payment (receipts) part is kept, unchanged. The calendar sync queue and the email queue are different things and stay.

## CC045 — proof of payment

| Route | Answer |
|---|---|
| `GET /api/transactions/:id/receipt` | `{ receipt: { attachment_id, transaction_id, or_number, amount, receipt_date, content_type, size_bytes, uploaded_by, uploaded_at } \| null }` |
| `POST /api/transactions/:id/receipt` | multipart `file, or_number, amount, receipt_date` → 201 `{ receipt }`; 400 field errors; 413 `RECEIPT_TOO_LARGE`; 409 `RECEIPT_EXISTS` / `RECEIPT_UPLOAD_IN_PROGRESS`; 503 `RECEIPT_STORAGE_UNAVAILABLE` / `RECEIPT_NOT_SAVED` |
| `DELETE /api/transactions/:id/receipt` | `{ deleted: true, storage_purged }`; 409 `RECEIPT_LOCKED` on a completed fee-based transaction (all roles); 503 `SERVICE_FEE_UNAVAILABLE` if the fee cannot be checked |
| `POST /api/transactions/:id/complete` | 409 `RECEIPT_REQUIRED` if Core says the service has a fee and no ACTIVE proof of payment exists; 503 `SERVICE_FEE_UNAVAILABLE` if Core cannot answer; neither refusal writes anything |
| `GET /api/transactions/:id/receipt/image` | the bytes; `cache-control: private, no-store`, `nosniff`, CSP `default-src 'none'` |
| `GET /api/jobs/receipt-storage-cleanup` | cron (CRON_SECRET), daily 01:40 UTC; blocked at the gateway |

- Who (**decided 11/13/2026**, RBAC table "View the transaction list (and its receipt)"): the receipt follows the transaction. `canAccessReceipts` = `canAccessTransaction`: **Super Admin all, Office Head own office, Office Staff own records** (transactions they started). The same scope reads, uploads and deletes, as for Start and Complete. Executive: 403 on all four routes even though it may read the transaction (the Executive read rule is not used for receipts), and no panel. Anonymous: 401 at the gateway and at Operations. General transaction access is unchanged.
- How the earlier gap was found and closed: the first version was office-scoped, so a same-office colleague got 403 on `GET /transactions/:id` but 200 on the receipt routes. `test/cc045-receipts.test.js` › "CC045 access follows the transaction" now asserts the colleague (staff A2) gets **403 on the transaction and on receipt details, photo, delete and upload**, nothing changes and no view is audited; the Office Head of the office and the starter are allowed. `test/cc045-blob-storage.test.js` repeats the refusal with the Blob adapter (no Blob call is made).
- File: `.jpg/.jpeg/.png`, 1 B – 2 MiB (2,097,152 B) inclusive; bytes must start with the JPEG `FF D8 FF` or PNG signature **and** match the extension and declared type (`application/octet-stream` counts as undeclared). Storage key `receipts/<transaction>/<uuid>`, never from the file name, never returned.
- Details: OR number `^[A-Za-z0-9][A-Za-z0-9-]{0,29}$` stored as text (leading zeros kept); amount `numeric(12,2)` in PostgreSQL and a fixed two-decimal **string** in JSON (`"150.00"`, never a float) — the money convention introduced here; receipt date a real date not after today (Manila).
- Audit (shared outbox): `RECEIPT_UPLOADED`, `RECEIPT_VIEWED`, `RECEIPT_DELETED` on entity `transaction` (tracking number), with actor, office, time and `{ attachment_id, content_type, size_bytes }` only — never the image, key, OR number, amount or date. A view is committed before bytes are read.
- Failures: upload = reserve PENDING row → put object → confirm ACTIVE + audit in one transaction. Storage failure → row DELETED, 503. Confirm failure → object deleted again, row DELETED, 503. Only ACTIVE rows are ever served. Delete = DELETED + payment details cleared + audit in one transaction, then object delete; if storage fails the answer is still `deleted` (unreadable) and `storage_purged_at` stays empty. **Recoverable cleanup:** the cron job (and `runReceiptStorageCleanup`) deletes objects of DELETED rows not yet purged and of PENDING rows older than 15 minutes; idempotent. A stale PENDING row also stops blocking a new upload after 15 minutes.

### Storage provider: private Vercel Blob (confirmed by BE Dev 1, 11/13/2026, hosted development demo only)
- `RECEIPT_STORAGE=vercel-blob` selects `createVercelBlobStorage` in `apps/operations-service/src/modules/receipts/storage.js`, using `@vercel/blob@2.8.2` (exact pin, published 10/14/2026; 2.9.0 was too new) on the server only: `put(key, bytes, { access: 'private', contentType, addRandomSuffix: false, allowOverwrite: false })`, `get(key, { access: 'private' })` read into a buffer capped at 2 MiB, `del(key)`. No token is passed: the SDK uses the function's Vercel OIDC token with `BLOB_STORE_ID`, and falls back to `BLOB_READ_WRITE_TOKEN` only when no OIDC token is available. Neither value nor the returned blob URL is ever read, logged or returned; SDK failures become `StorageUnavailableError("Private Blob <ErrorName>")` → 503 `RECEIPT_STORAGE_UNAVAILABLE`.
- Without `BLOB_STORE_ID` or `BLOB_READ_WRITE_TOKEN` the adapter reports "no Blob store is connected" → upload and image 503 (details reads and deletes of existing rows still work). `memory` (tests) and `filesystem` (local dev) are kept and stay refused when `VERCEL` is set.
- Neon keeps the receipt row, OR number, amount, date and the audit outbox; Blob keeps only the bytes. The browser gets bytes only from `GET /api/operations/transactions/:id/receipt/image` (session on every request, `Cache-Control: private, no-store`).
- Cleanup stays one daily cron (`/api/jobs/receipt-storage-cleanup`, `40 1 * * *`), which fits Hobby's once-a-day cron limit.
- Automated tests use an SDK double (`test/cc045-blob-storage.test.js`); nothing in the test suite calls Vercel.
- **Real receipts are outside this demo and need the approved privacy notice.** Dummy images only.

### Operations environment settings (Vercel project `operations-service`)
| Setting | Value | Notes |
|---|---|---|
| `RECEIPT_STORAGE` | `vercel-blob` | Development/Preview environment of the demo only. |
| Blob store | create a **private** store; connect it to the Operations project for the same environment | Connecting adds `BLOB_STORE_ID` (and/or `BLOB_READ_WRITE_TOKEN`). Do not expose either as `NEXT_PUBLIC_*`. |
| OIDC | Project → Settings → Security → Secure backend access with OIDC federation **enabled** (default issuer mode) | Gives the functions `VERCEL_OIDC_TOKEN`; with `BLOB_STORE_ID` the SDK uses OIDC. If only `BLOB_READ_WRITE_TOKEN` is present the adapter still works with that token. |
| `CRON_SECRET` | existing | The cleanup job is one more daily entry in `vercel.json`. |
| Database | run migration `1794900200000-Cc045TransactionReceipts` on the demo Neon branch before deploying Operations | Hosted migrations are BE Dev 1's step. |

### Hosted smoke test (dummy receipts only)
Use two small synthetic images (e.g. a 1×1 PNG and a solid-colour JPEG under 2 MB, no real receipt). `$OPS` = `https://<gateway-host>/api/operations`; tokens from signing in as each role in the browser (DevTools) or the demo accounts.
1. **Authorised upload** (Office Staff who started transaction `$TX`): `curl -s -X POST "$OPS/transactions/$TX/receipt" -H "Authorization: Bearer $STAFF" -F file=@dummy.png -F or_number=000123 -F amount=150 -F receipt_date=<today YYYY-MM-DD>` → 201, `or_number "000123"`, `amount "150.00"`; the JSON has no `vercel-storage`/`blob` URL.
2. **Authorised view:** `curl -s -D - -o out.png "$OPS/transactions/$TX/receipt/image" -H "Authorization: Bearer $HEAD"` → 200, `cache-control: private, no-store`, `content-type: image/png`; `out.png` equals `dummy.png`.
3. **Denied:** the same image request with no `Authorization` → 401 (gateway); with an Executive token → 403; with an Office Staff token of another office → 403; with an Office Staff token of the **same** office who did not start `$TX` → 403. Also `GET $OPS/transactions/$TX/receipt` as Executive → 403 while `GET $OPS/transactions/$TX` as Executive → 200 without receipt fields.
4. **Delete:** `curl -s -X DELETE "$OPS/transactions/$TX/receipt" -H "Authorization: Bearer $HEAD"` → `{"deleted":true,"storage_purged":true}`; the image request now → 404.
5. **Audit:** as Super Admin open the Logs page and find the transaction's tracking number → `RECEIPT_UPLOADED`, `RECEIPT_VIEWED`, `RECEIPT_DELETED` with actor, office and time; none shows the OR number, amount, date, storage key or a URL. (Delivery to Oversight is by the audit outbox: immediately after the response, else at the next outbox cron.)
6. **Store is private:** Vercel dashboard → Storage → the Blob store → its settings show **Private** access, and the Browser lists `receipts/<tx>/<uuid>` while the upload exists. Copy that blob's URL from the dashboard and open it in a private window with no Vercel session → it must be refused (not the image). Never paste the URL anywhere else. After step 4 the object is gone from the Browser list.
7. **Usage:** Vercel dashboard → (team) Usage → Blob (storage size, simple/advanced operations, data transfer) and Functions/Cron for the Operations project. Delete the dummy objects after the demo (step 4 or the cleanup job). If an upload answers 503 `RECEIPT_STORAGE_UNAVAILABLE`, check the store connection and `RECEIPT_STORAGE` in the Operations function logs (they show only `Private Blob <ErrorName>`).

## Migrations

| Service | Migration | Change |
|---|---|---|
| Operations | `1794900200000-Cc045TransactionReceipts` | table `transaction_receipts` (+ FK, unique key, check, 2 partial indexes) |

It has a `down`; table drops are guarded by `assertTablesEmptyBeforeDrop`. Run it on the database before deploying Operations code that reads receipts. Take a backup and rehearse on a database copy first.

## Manual QA (synthetic data)
Transaction detail as Office Staff/Head/Super Admin: attach a dummy JPEG/PNG with OR `000123`, amount `150` → shows `000123`, ₱150.00; View photo; Delete. As Executive: no Proof of payment section; direct `GET …/receipt` → 403.

## Known failures outside this work (follow-up)
Both reproduce on base `dead57cd6b8c`.
- **`test:safety` › Oversight "migrate:run matches db:sync": separate change.**
  - Cause: `1794600000000-Cc032Complaints` names the key `rate_limit_hits_pkey`; entity sync names it `PK_d392e81d922afbaed7efb3f1184`.
  - The separate Oversight migration `1794900100000-Cc032RateLimitKeyName` renames `rate_limit_hits_pkey` to `PK_d392e81d922afbaed7efb3f1184`. It accepts a primary key already using the target name and refuses an unexpected name or definition. No runtime impact.
- Also on the base, files untouched here:
  - The Identity revert-order assertion expects `Cc046TrimmedPosition`.
  - Four Frontend unit tests check `late-risk/page.js` and `transactions/[id]/page.js`.
  - Oversight lint: two unused imports in `test/complaints.test.js`.

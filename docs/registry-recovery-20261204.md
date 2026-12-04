# Registry recovery and administrator directory

The S8-59 maintenance planner previously replaced every populated registry name with `Citizen`. Registry identities now belong to reviewed imports and names-only recovery. The planner preserves them, and its SQL allowlist rejects registry patches, including old cleanup plans.

On December 4, 2026, a verified local backup captured all 3,550 production registry rows and both import records before recovery. Neon snapshot and branch quotas prevented a new provider backup; no existing backup was deleted. Both original November 8 mock CSVs were checked against every backed-up non-name import field. A rehearsed transaction restored names only, with whole-row backup digests, expected update counts, protected-field integrity checks, and a count-only audit event. Production verification found 3,550 distinct names, no `Citizen` placeholders, and 53 name matches for John. Import history, emails, student numbers, status, programs, validity dates, and existing timestamps were preserved.

## Access

- `GET /api/operations/registry/people` (Operations: `/api/registry/people`) is Super Admin only. It accepts optional `q`, `program`, `status`, `page`, and `page_size` (maximum 100). Program/name/status filters run before deterministic pagination. The response includes `items`, `total`, `page`, and `page_size`, excludes email, and is private/no-store. A browsing audit records only page and returned count.
- Super Admin can open the Individual Student / Alumni Directory without entering a query, browse every page, filter names/student numbers, and inspect whole program rosters.
- Office Head and Staff retain the existing search-only transaction picker. They cannot call the browsing endpoint. Their search still requires a complete student number or at least three name letters, returns at most ten records, and keeps its existing audit and rate limit.

## Verification

- 23 PostgreSQL-backed checks: directory authorization, pagination, filtering before pagination, literal wildcard handling, field privacy, parameter validation, existing search, and Start behavior.
- 35 frontend checks: API parameters, demo pagination, imports, and existing role/page restrictions.
- 7 cleanup checks: preservation of registry names and rejection of stale registry cleanup plans.
- Isolated restoration rehearsal: 3,550 restored names, other fields unchanged, one audit event, stale replay rejected.
- Browser verification uses the production frontend build and real route handlers against an isolated PostgreSQL database. Identity and notifications are stubbed locally. It covers automatic administrator browsing, next page, name filtering, clear search, full program rosters, mobile layout, and no registry reads for Office Head/Staff.
- Frontend and Operations production builds passed.

Backup files and screenshots are kept outside this repository in the private task evidence directory. No source CSV contents, registry emails, credentials, or backup data are committed.

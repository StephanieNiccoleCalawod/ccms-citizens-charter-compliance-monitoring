import { RateLimitHit } from 'ccms-shared';
import { EntitySchema } from 'typeorm';

// ---- Logs (ERD section 8, with the Sprint 4 approvals of 10/18, Decision G15) ----

// One audit entry, written once and never changed (D6): UPDATE, DELETE and TRUNCATE are not granted to any
// application role (src/lib/after-sync.js). audit_id is the id the sending service made, so a re-sent event is
// recognised and ignored. There are no foreign keys: user and office are plain IDs owned by other services.
// entity_id is text (UUIDs and "campus" are both valid) and actor_role also allows "system".
// The (occurred_at DESC) and (office_id, occurred_at DESC) indexes and the actor CHECK are created in after-sync.
export const AuditLog = new EntitySchema({
  name: 'AuditLog',
  tableName: 'audit_log',
  columns: {
    auditId: { name: 'audit_id', type: 'uuid', primary: true },
    actorUserId: { name: 'actor_user_id', type: 'uuid', nullable: true },
    actorRole: { name: 'actor_role', type: 'varchar', length: 30 },
    action: { type: 'varchar', length: 80 },
    entityType: { name: 'entity_type', type: 'varchar', length: 60 },
    entityId: { name: 'entity_id', type: 'varchar', length: 100, nullable: true },
    entityName: { name: 'entity_name', type: 'varchar', length: 300, nullable: true },
    officeId: { name: 'office_id', type: 'uuid', nullable: true },
    beforeValue: { name: 'before_value', type: 'jsonb', nullable: true },
    afterValue: { name: 'after_value', type: 'jsonb', nullable: true },
    ipAddress: { name: 'ip_address', type: 'varchar', length: 64, nullable: true },
    occurredAt: { name: 'occurred_at', type: 'timestamptz' },
    receivedAt: { name: 'received_at', type: 'timestamptz', default: () => 'now()' },
  },
  indices: [
    { name: 'audit_log_action_idx', columns: ['action'] },
    { name: 'audit_log_entity_type_idx', columns: ['entityType'] },
    { name: 'audit_log_actor_idx', columns: ['actorUserId'] },
  ],
});

// ---- TT2 analytics projection (spec 2.2) ----
// One row per transaction: the snapshot with the highest event_version received from Operations (live feed or backfill).
// Field meanings are in ccms-shared/src/analytics.js. is_seeded is derived here from the tracking number (K16).
// The CHECK, the indexes and the grants are created in after-sync / the TT2 migration. No foreign keys: every ID is a
// value owned by another service.
export const AnalyticsTransaction = new EntitySchema({
  name: 'AnalyticsTransaction',
  tableName: 'analytics_transactions',
  columns: {
    transactionId: { name: 'transaction_id', type: 'uuid', primary: true, primaryKeyConstraintName: 'analytics_transactions_pkey' },
    trackingNo: { name: 'tracking_no', type: 'varchar', length: 60 },
    officeId: { name: 'office_id', type: 'uuid' },
    serviceId: { name: 'service_id', type: 'uuid' },
    serviceCode: { name: 'service_code', type: 'varchar', length: 200 },
    classification: { type: 'varchar', length: 20 },
    clientType: { name: 'client_type', type: 'varchar', length: 20 },
    standardDays: { name: 'standard_days', type: 'int' },
    standardHours: { name: 'standard_hours', type: 'int' },
    standardMinutes: { name: 'standard_minutes', type: 'int' },
    startedAt: { name: 'started_at', type: 'timestamptz' },
    endedAt: { name: 'ended_at', type: 'timestamptz', nullable: true },
    status: { type: 'varchar', length: 20 },
    elapsedWorkingMinutes: { name: 'elapsed_working_minutes', type: 'int', nullable: true },
    isCompliant: { name: 'is_compliant', type: 'boolean', nullable: true },
    varianceMinutes: { name: 'variance_minutes', type: 'int', nullable: true },
    heldMinutes: { name: 'held_minutes', type: 'int' },
    isBackdated: { name: 'is_backdated', type: 'boolean' },
    startedOutsideHours: { name: 'started_outside_hours', type: 'boolean' },
    registryStatus: { name: 'registry_status', type: 'varchar', length: 12 },
    registryMissReason: { name: 'registry_miss_reason', type: 'varchar', length: 20, nullable: true },
    outcome: { type: 'varchar', length: 12, nullable: true },
    startedByUserId: { name: 'started_by_user_id', type: 'uuid' },
    endedByUserId: { name: 'ended_by_user_id', type: 'uuid', nullable: true },
    counterId: { name: 'counter_id', type: 'uuid', nullable: true },
    eventVersion: { name: 'event_version', type: 'int' },
    // CC040: whole minutes from the queue ticket's issue to the Start; null = no ticket. Never a compliance input.
    queueWaitMinutes: { name: 'queue_wait_minutes', type: 'int', nullable: true },
    isSeeded: { name: 'is_seeded', type: 'boolean' },
    receivedAt: { name: 'received_at', type: 'timestamptz', default: () => 'now()' },
  },
});

// TT2 backfill progress: the committed cursor of the current pass and a lease that stops overlapping runs.
export const AnalyticsBackfillState = new EntitySchema({
  name: 'AnalyticsBackfillState',
  tableName: 'analytics_backfill_state',
  columns: {
    jobName: { name: 'job_name', type: 'varchar', length: 40, primary: true, primaryKeyConstraintName: 'analytics_backfill_state_pkey' },
    nextCursor: { name: 'next_cursor', type: 'varchar', length: 200, nullable: true },
    passStartedAt: { name: 'pass_started_at', type: 'timestamptz', nullable: true },
    passRows: { name: 'pass_rows', type: 'int', default: 0 },
    passesCompleted: { name: 'passes_completed', type: 'int', default: 0 },
    lastPassCompletedAt: { name: 'last_pass_completed_at', type: 'timestamptz', nullable: true },
    leaseToken: { name: 'lease_token', type: 'uuid', nullable: true },
    leaseUntil: { name: 'lease_until', type: 'timestamptz', nullable: true },
    lastError: { name: 'last_error', type: 'varchar', length: 500, nullable: true },
    updatedAt: { name: 'updated_at', type: 'timestamptz', default: () => 'now()' },
  },
});

// The Logs module receives and shows audit entries: it has no outbox and sends nothing out (BR-LOG-001). TT2 adds the
// analytics projection, which it also only receives.
// Sprint 6 TT1: ids of seeded rows removed from the projection; the upsert never writes them again. The purge function
// and grants are created in after-sync / migrations/1794528400000-Tt1AnalyticsTombstones.js.
export const AnalyticsTombstone = new EntitySchema({
  name: 'AnalyticsTombstone',
  tableName: 'analytics_tombstones',
  columns: {
    transactionId: { name: 'transaction_id', type: 'uuid', primary: true, primaryKeyConstraintName: 'analytics_tombstones_pkey' },
    removedAt: { name: 'removed_at', type: 'timestamptz', default: () => 'now()' },
  },
});

// Sprint 6 CC032/CC033: a complaint filed without an account. The citizen's name and email are optional and stay in this table
// only (never in the audit log). status is RECEIVED until staff handling exists (Sprint 7). No foreign keys: the office is Core's.
export const Complaint = new EntitySchema({
  name: 'Complaint',
  tableName: 'complaints',
  columns: {
    complaintId: { name: 'complaint_id', type: 'uuid', primary: true, primaryKeyConstraintName: 'complaints_pkey' },
    // DEF-10 B: 6 characters for old references, 32 (CMP-YYYYMMDD-XXXX-XXXX-XXXX-XXXX) for new ones.
    reference: { type: 'varchar', length: 40 },
    officeId: { name: 'office_id', type: 'uuid' },
    category: { type: 'varchar', length: 40 },
    description: { type: 'varchar', length: 2000 },
    trackingNo: { name: 'tracking_no', type: 'varchar', length: 60, nullable: true },
    complainantName: { name: 'complainant_name', type: 'varchar', length: 200, nullable: true },
    complainantEmail: { name: 'complainant_email', type: 'varchar', length: 254, nullable: true },
    status: { type: 'varchar', length: 20 },
    createdAt: { name: 'created_at', type: 'timestamptz', default: () => 'now()' },
    // Sprint 7 CC034: staff handling. due_at = 5 working days after filing (Core /deadline); the CHECK is in after-sync / migrations.
    dueAt: { name: 'due_at', type: 'timestamptz', nullable: true },
    acknowledgedAt: { name: 'acknowledged_at', type: 'timestamptz', nullable: true },
    acknowledgedBy: { name: 'acknowledged_by', type: 'uuid', nullable: true },
    resolvedAt: { name: 'resolved_at', type: 'timestamptz', nullable: true },
    resolvedBy: { name: 'resolved_by', type: 'uuid', nullable: true },
    reply: { type: 'varchar', length: 2000, nullable: true },
    // Global duplicate-request protection: a salted hash of the complaint's content, contact details and the filer's
    // address, bucketed to a short time window. The partial unique index enforcing one row per key lives in
    // after-sync / migrations/1796000000000-ComplaintsDedupe.js (TypeORM cannot declare partial indexes).
    dedupeKey: { name: 'dedupe_key', type: 'varchar', length: 64, nullable: true },
  },
  uniques: [{ name: 'complaints_reference_uq', columns: ['reference'] }],
});


// DEF-10 E: the complaint email queue. One row per complaint and kind (received, acknowledged, resolved); the idempotency key is
// stable for every attempt. subject/body are written when queued so a retry sends the same bytes. The recipient is read from the
// complaint at send time, never copied here. The CHECK, the partial index and the grants are in after-sync / migrations/1797000000000-ComplaintEmails.js.
export const ComplaintEmail = new EntitySchema({
  name: 'ComplaintEmail',
  tableName: 'complaint_emails',
  columns: {
    emailId: { name: 'email_id', type: 'uuid', primary: true, primaryKeyConstraintName: 'complaint_emails_pkey' },
    complaintId: { name: 'complaint_id', type: 'uuid' },
    kind: { type: 'varchar', length: 20 },
    status: { type: 'varchar', length: 20 },
    subject: { type: 'varchar', length: 200 },
    body: { type: 'text' },
    idempotencyKey: { name: 'idempotency_key', type: 'varchar', length: 100 },
    attempts: { type: 'int', default: 0 },
    nextAttemptAt: { name: 'next_attempt_at', type: 'timestamptz', default: () => 'now()' },
    firstAttemptAt: { name: 'first_attempt_at', type: 'timestamptz', nullable: true },
    lastError: { name: 'last_error', type: 'varchar', length: 40, nullable: true },
    providerMessageId: { name: 'provider_message_id', type: 'varchar', length: 200, nullable: true },
    sentAt: { name: 'sent_at', type: 'timestamptz', nullable: true },
    createdAt: { name: 'created_at', type: 'timestamptz', default: () => 'now()' },
  },
  uniques: [
    { name: 'complaint_emails_complaint_kind_uq', columns: ['complaintId', 'kind'] },
    { name: 'complaint_emails_key_uq', columns: ['idempotencyKey'] },
  ],
});


// Sprint 7 CC029/CC030/CC031: an office's accomplishment report for a period. figures is the KPI module's answer for the office
// (total plus one entry per service, with service and office names kept as they were when generated); once PUBLISHED it is frozen.
// The CHECK, the partial unique indexes and the grants are created in after-sync / migrations/1794700000000-Cc029Reports.js.
// officeId/serviceId are nullable: null officeId is a Super Admin "Whole Office" (all offices) report; null serviceId (with a
// named officeId) is an Office Head "Whole Service" report (every service in their office). Both added in
// migrations/<ts>-ReportsOfficeServiceScope.js. No foreign keys: every ID belongs to another service, or points at another
// version of the same report.
export const Report = new EntitySchema({
  name: 'Report',
  tableName: 'reports',
  columns: {
    reportId: { name: 'report_id', type: 'uuid', primary: true, primaryKeyConstraintName: 'reports_pkey' },
    officeId: { name: 'office_id', type: 'uuid', nullable: true },
    officeName: { name: 'office_name', type: 'varchar', length: 200, nullable: true },
    serviceId: { name: 'service_id', type: 'uuid', nullable: true },
    serviceName: { name: 'service_name', type: 'varchar', length: 200, nullable: true },
    periodType: { name: 'period_type', type: 'varchar', length: 12 },
    periodFrom: { name: 'period_from', type: 'date' },
    periodTo: { name: 'period_to', type: 'date' },
    version: { type: 'int' },
    status: { type: 'varchar', length: 12 },
    figures: { type: 'jsonb' },
    generatedBy: { name: 'generated_by', type: 'uuid' },
    generatedAt: { name: 'generated_at', type: 'timestamptz', default: () => 'now()' },
    publishedBy: { name: 'published_by', type: 'uuid', nullable: true },
    publishedByName: { name: 'published_by_name', type: 'varchar', length: 200, nullable: true },
    publishedAt: { name: 'published_at', type: 'timestamptz', nullable: true },
    supersedeReason: { name: 'supersede_reason', type: 'varchar', length: 500, nullable: true },
    supersedesReportId: { name: 'supersedes_report_id', type: 'uuid', nullable: true },
    // Set only on a Super Admin's private saved copy (see migrations/1796800000000-ReportsPrivateCopies.js).
    ownerId: { name: 'owner_id', type: 'uuid', nullable: true },
  },
});

// A personal report belongs to exactly one person, generated from Operations, first kept as a DRAFT, then frozen by
// that same person through Publish. It deliberately lives apart from the official office reports above: personal
// reports never replace, publish, or expose an office report. `kind` tells apart the two features that share this one
// table: 'person' (Report by Person, an Office Staff/Office Head snapshot of someone's own or their office's figures)
// and 'transaction' (the Office Staff Transaction Report, generated from Operations' my-log) - without it, a Report by
// Person draft and a Transaction Report draft for the same person and period would collide on the same unique index.
// Constraints, indexes and grants are in after-sync / migrations 1796100000000 and <ts>-PersonalReportsKind.
export const PersonalReport = new EntitySchema({
  name: 'PersonalReport',
  tableName: 'personal_reports',
  columns: {
    reportId: { name: 'report_id', type: 'uuid', primary: true, primaryKeyConstraintName: 'personal_reports_pkey' },
    officeId: { name: 'office_id', type: 'uuid' },
    personId: { name: 'person_id', type: 'uuid' },
    personName: { name: 'person_name', type: 'varchar', length: 200, nullable: true },
    kind: { type: 'varchar', length: 20, default: 'person' },
    periodFrom: { name: 'period_from', type: 'date' },
    periodTo: { name: 'period_to', type: 'date' },
    status: { type: 'varchar', length: 12 },
    figures: { type: 'jsonb' },
    generatedAt: { name: 'generated_at', type: 'timestamptz', default: () => 'now()' },
    publishedAt: { name: 'published_at', type: 'timestamptz', nullable: true },
  },
});

// Opens-at/closes-at window during which an Office Staff member may publish their own Transaction Report (never a
// Report by Person, which has no window). One row per office: Super Admin may set any office's window, an Office
// Head only their own. No row means no window configured yet (and Publish stays disabled with a reason); the API
// writes both boundaries together.
// `version` guards against two people saving over each other, the same optimistic-locking idea `office_schedules`
// already uses (CC048), without that table's separate `*_versions` companion since contention here is far lower - one
// office at a time. The CHECK, and the grants, are created in after-sync / migrations/<ts>-SubmissionWindows.js.
export const SubmissionWindow = new EntitySchema({
  name: 'SubmissionWindow',
  tableName: 'submission_windows',
  columns: {
    officeId: { name: 'office_id', type: 'uuid', primary: true, primaryKeyConstraintName: 'submission_windows_pkey' },
    opensAt: { name: 'opens_at', type: 'timestamptz', nullable: true },
    closesAt: { name: 'closes_at', type: 'timestamptz', nullable: true },
    version: { type: 'int', default: 1 },
    updatedBy: { name: 'updated_by', type: 'uuid', nullable: true },
    updatedAt: { name: 'updated_at', type: 'timestamptz', default: () => 'now()' },
  },
});

// Sprint 7 CC055: the notifications a user has marked as read (the notification itself is worked out on each request, never stored).
// Created with its index and grants in after-sync / migrations/1795000000000-Cc055NotificationReads.js.
export const NotificationRead = new EntitySchema({
  name: 'NotificationRead',
  tableName: 'notification_reads',
  columns: {
    userId: { name: 'user_id', type: 'uuid', primary: true, primaryKeyConstraintName: 'notification_reads_pkey' },
    notificationKey: { name: 'notification_key', type: 'varchar', length: 200, primary: true, primaryKeyConstraintName: 'notification_reads_pkey' },
    readAt: { name: 'read_at', type: 'timestamptz', default: () => 'now()' },
  },
});

export const SeedEnrichmentRun = new EntitySchema({
  name: 'SeedEnrichmentRun', tableName: 'seed_enrichment_runs', columns: {
    runId: { name: 'run_id', type: 'uuid', primary: true, primaryKeyConstraintName: 'seed_enrichment_runs_pkey' },
    sourceRunId: { name: 'source_run_id', type: 'uuid' },
    operatorId: { name: 'operator_id', type: 'uuid' }, kind: { type: 'varchar', length: 20 },
    planDigest: { name: 'plan_digest', type: 'varchar', length: 64 }, counts: { type: 'jsonb' },
    createdAt: { name: 'created_at', type: 'timestamptz', default: () => 'now()' },
    removedAt: { name: 'removed_at', type: 'timestamptz', nullable: true },
  },
});
export const SeededComplaint = new EntitySchema({
  name: 'SeededComplaint', tableName: 'seeded_complaints', columns: {
    complaintId: { name: 'complaint_id', type: 'uuid', primary: true, primaryKeyConstraintName: 'seeded_complaints_pkey' },
    runId: { name: 'run_id', type: 'uuid' },
    createdAt: { name: 'created_at', type: 'timestamptz', default: () => 'now()' },
  },
});

export const ReportPreview = new EntitySchema({
  name: 'ReportPreview', tableName: 'report_previews', columns: {
    tokenHash: { name: 'token_hash', type: 'varchar', length: 64, primary: true, primaryKeyConstraintName: 'report_previews_pkey' },
    actorId: { name: 'actor_id', type: 'uuid' },
    report: { type: 'jsonb' },
    expiresAt: { name: 'expires_at', type: 'timestamptz' },
  },
  indices: [{ name: 'report_previews_expires_idx', columns: ['expiresAt'] }],
});

// REV-06 email for every notification: one row per recipient and notice key (unique), so a notice is emailed once. The subject/body are written
// when queued (every attempt sends the same bytes); the recipient address is never stored (Identity is asked at send time). The CHECK, the
// partial index and the grants are in after-sync / migrations/1797600000000-NoticeEmails.js.
export const NoticeEmail = new EntitySchema({
  name: 'NoticeEmail',
  tableName: 'notice_emails',
  columns: {
    noticeEmailId: { name: 'notice_email_id', type: 'uuid', primary: true, primaryKeyConstraintName: 'notice_emails_pkey' },
    recipientAccountId: { name: 'recipient_account_id', type: 'uuid' },
    noticeKey: { name: 'notice_key', type: 'varchar', length: 200 },
    noticeType: { name: 'notice_type', type: 'varchar', length: 40 },
    officeId: { name: 'office_id', type: 'uuid', nullable: true },
    status: { type: 'varchar', length: 20 },
    subject: { type: 'varchar', length: 200 },
    body: { type: 'text' },
    idempotencyKey: { name: 'idempotency_key', type: 'varchar', length: 100 },
    attempts: { type: 'int', default: 0 },
    nextRetryAt: { name: 'next_retry_at', type: 'timestamptz', default: () => 'now()' },
    firstAttemptAt: { name: 'first_attempt_at', type: 'timestamptz', nullable: true },
    lastAttemptAt: { name: 'last_attempt_at', type: 'timestamptz', nullable: true },
    lastErrorCode: { name: 'last_error_code', type: 'varchar', length: 40, nullable: true },
    providerMessageId: { name: 'provider_message_id', type: 'varchar', length: 200, nullable: true },
    sentAt: { name: 'sent_at', type: 'timestamptz', nullable: true },
    createdAt: { name: 'created_at', type: 'timestamptz', default: () => 'now()' },
  },
  uniques: [
    { name: 'notice_emails_recipient_key_uq', columns: ['recipientAccountId', 'noticeKey'] },
    { name: 'notice_emails_idempotency_uq', columns: ['idempotencyKey'] },
  ],
});

export const entities = [SeedEnrichmentRun, SeededComplaint, AuditLog, AnalyticsTransaction, AnalyticsBackfillState, AnalyticsTombstone, Complaint, ComplaintEmail, RateLimitHit, Report, PersonalReport, SubmissionWindow, NotificationRead, ReportPreview, NoticeEmail];

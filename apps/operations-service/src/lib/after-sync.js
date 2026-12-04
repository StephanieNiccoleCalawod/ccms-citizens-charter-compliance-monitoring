import { migrateSprint4Operations } from './migrations/sprint4-critical.js';
import { migrateSprint5Operations } from './migrations/sprint5.js';
import { migrateSprint6Operations } from './migrations/sprint6.js';
import { REGISTRY_CHECK, REGISTRY_CHECK_NAME } from '../../migrations/1794528100000-Cc044RegistryAtStart.js';
import { QUEUE_CONSTRAINTS, QUEUE_INDEXES } from '../../migrations/1794900000000-Cc039QueueTickets.js';
import { QUEUE_LINK_CONSTRAINTS, QUEUE_LINK_INDEX } from '../../migrations/1794900100000-Cc040QueueTicketLink.js';
import { RECEIPT_CONSTRAINTS, RECEIPT_INDEXES } from '../../migrations/1794900200000-Cc045TransactionReceipts.js';
import { RATING_CONSTRAINTS, RATING_INDEXES } from '../../migrations/1795000100000-Cc057ServiceRatings.js';
import { FORECAST_EXCLUSION_SQL } from '../../migrations/1795478400000-S850TrainingExclusions.js';
import { QUEUE_DEVICE_TOKEN_INDEX } from '../../migrations/1795478500000-QueueDeviceToken.js';
import { QUEUE_SERVICE_CONSTRAINTS, QUEUE_SERVICE_INDEXES, QUEUE_VISIT_INDEXES } from '../../migrations/1795900000000-QueueMultiServiceVisit.js';
import { QUEUE_TICKETS_WITH_CANCEL_CHECK } from '../../migrations/1795950000000-QueueTicketCancellation.js';
// Runs after TypeORM has created the tables. Everything here is idempotent.
// TypeORM cannot declare expression indexes, partial unique indexes, foreign keys with our names or CHECK
// constraints, so the Transaction data rules live here as well as in the service code.
async function addConstraint(dataSource, table, name, definition) {
  const rows = await dataSource.query('SELECT 1 FROM pg_constraint WHERE conname = $1', [name]);
  if (!rows.length) await dataSource.query(`ALTER TABLE ${table} ADD CONSTRAINT ${name} ${definition}`);
}

// The single settings row, created on first start with the defaults (hold off, counters off, auto-close off).
export const DEFAULT_SETTINGS_SQL = `
  INSERT INTO transaction_settings (id, hold_enabled, counters_enabled, version) VALUES (1, false, false, 1)
  ON CONFLICT (id) DO NOTHING`;

export const OPEN_STATUSES = "('IN_PROGRESS', 'ON_HOLD')";

export async function afterSync(dataSource) {
  await migrateSprint4Operations(dataSource);
  await migrateSprint5Operations(dataSource);
  await migrateSprint6Operations(dataSource);
  const [exclusionColumn] = await dataSource.query("SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='forecast_runs' AND column_name='excluded_transaction_count'");
  if (!exclusionColumn) await dataSource.query(FORECAST_EXCLUSION_SQL);
  await settingsRules(dataSource);
  await counterRules(dataSource);
  await transactionRules(dataSource);
  await analyticsOutboxRules(dataSource);
  await transactionRegistryRules(dataSource);
  await transactionEmailRules(dataSource);
  await seedProvenanceRules(dataSource);
  await queueRules(dataSource);
  await receiptRules(dataSource);
  await ratingRules(dataSource);
}

// CC057 (keep identical to migrations/1795000100000-Cc057ServiceRatings.js).
async function ratingRules(dataSource) {
  for (const [name, definition] of RATING_CONSTRAINTS) await addConstraint(dataSource, 'service_ratings', name, definition);
  for (const sql of RATING_INDEXES) await dataSource.query(sql);
}

// CC045 (keep identical to migrations/1794900200000-Cc045TransactionReceipts.js).
async function receiptRules(dataSource) {
  for (const [name, definition] of RECEIPT_CONSTRAINTS) await addConstraint(dataSource, 'transaction_receipts', name, definition);
  for (const sql of RECEIPT_INDEXES) await dataSource.query(sql);
}

// CC039 (keep identical to migrations/1794900000000-Cc039QueueTickets.js and QueueTicketCancellation).
async function queueRules(dataSource) {
  for (const [table, name, definition] of QUEUE_CONSTRAINTS) {
    if (name === 'queue_tickets_values_ck') continue;
    await addConstraint(dataSource, table, name, definition);
  }
  const [ticketCheck] = await dataSource.query("SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = 'queue_tickets_values_ck'");
  if (!ticketCheck) {
    await dataSource.query(`ALTER TABLE queue_tickets ADD CONSTRAINT queue_tickets_values_ck CHECK (${QUEUE_TICKETS_WITH_CANCEL_CHECK})`);
  } else if (!ticketCheck.def.includes('CANCELLED')) {
    await dataSource.query('ALTER TABLE queue_tickets DROP CONSTRAINT queue_tickets_values_ck');
    await dataSource.query(`ALTER TABLE queue_tickets ADD CONSTRAINT queue_tickets_values_ck CHECK (${QUEUE_TICKETS_WITH_CANCEL_CHECK})`);
  }
  for (const sql of QUEUE_INDEXES) await dataSource.query(sql);
  // CC040 (keep identical to migrations/1794900100000-Cc040QueueTicketLink.js).
  for (const [name, definition] of QUEUE_LINK_CONSTRAINTS) await addConstraint(dataSource, 'transactions', name, definition);
  await dataSource.query(QUEUE_LINK_INDEX);
  // Service-First Ticketing (keep identical to migrations/1795478500000-QueueDeviceToken.js).
  await dataSource.query(QUEUE_DEVICE_TOKEN_INDEX);
  // Multi-Service Selection Management (keep identical to migrations/1795900000000-QueueMultiServiceVisit.js).
  for (const sql of QUEUE_VISIT_INDEXES) await dataSource.query(sql);
  for (const [name, definition] of QUEUE_SERVICE_CONSTRAINTS) await addConstraint(dataSource, 'queue_ticket_services', name, definition);
  for (const sql of QUEUE_SERVICE_INDEXES) await dataSource.query(sql);
}

// CC044 (keep identical to migrations/1794528100000-Cc044RegistryAtStart.js).
async function transactionRegistryRules(dataSource) {
  await addConstraint(dataSource, 'transactions', REGISTRY_CHECK_NAME, `CHECK (${REGISTRY_CHECK})`);
}

// CC049 (keep identical to migrations/1794528200000-Cc049TransactionEmails.js).
async function transactionEmailRules(dataSource) {
  await addConstraint(dataSource, 'transaction_emails', 'transaction_emails_transaction_fk', 'FOREIGN KEY (transaction_id) REFERENCES transactions (transaction_id)');
  await addConstraint(dataSource, 'transaction_emails', 'transaction_emails_kind_uq', 'UNIQUE (transaction_id, kind)');
  await addConstraint(dataSource, 'transaction_emails', 'transaction_emails_key_uq', 'UNIQUE (idempotency_key)');
  await addConstraint(
    dataSource,
    'transaction_emails',
    'transaction_emails_values_ck',
    "CHECK (kind IN ('ACKNOWLEDGEMENT') AND status IN ('PENDING', 'SENDING', 'SENT', 'FAILED') AND attempts >= 0 AND (status <> 'SENT' OR sent_at IS NOT NULL) AND ((status = 'SENDING') = (claim_token IS NOT NULL)))",
  );
  await dataSource.query("CREATE INDEX IF NOT EXISTS transaction_emails_due_idx ON transaction_emails (next_attempt_at, created_at) WHERE status IN ('PENDING', 'SENDING', 'FAILED')");
}

// Sprint 6 TT1 (keep identical to migrations/1794528300000-Tt1SeedProvenance.js).
async function seedProvenanceRules(dataSource) {
  await addConstraint(dataSource, 'seed_runs', 'seed_runs_mode_ck', "CHECK (mode IN ('IMPORT', 'APPEND', 'REMOVE', 'REMOVE_RUN', 'RECEIPTS'))");
  await addConstraint(dataSource, 'seeded_receipts', 'seeded_receipts_run_id_fkey', 'FOREIGN KEY (run_id) REFERENCES seed_runs(run_id)');
  await addConstraint(dataSource, 'seeded_receipts', 'seeded_receipts_storage_key_key', 'UNIQUE (storage_key)');
  await dataSource.query('CREATE INDEX IF NOT EXISTS seeded_receipts_transaction_idx ON seeded_receipts(transaction_id)');
  await dataSource.query('CREATE INDEX IF NOT EXISTS seeded_receipts_run_idx ON seeded_receipts(run_id)');
  await addConstraint(dataSource, 'seed_runs', 'seed_runs_target_run_id_fkey', 'FOREIGN KEY (target_run_id) REFERENCES seed_runs(run_id)');
  await addConstraint(dataSource, 'seed_enrichment_runs', 'seed_enrichment_runs_source_run_id_fkey', 'FOREIGN KEY (source_run_id) REFERENCES seed_runs(run_id)');
  await addConstraint(dataSource, 'seeded_ratings', 'seeded_ratings_rating_id_fkey', 'FOREIGN KEY (rating_id) REFERENCES service_ratings(rating_id)');
  await addConstraint(dataSource, 'seeded_ratings', 'seeded_ratings_run_id_fkey', 'FOREIGN KEY (run_id) REFERENCES seed_enrichment_runs(run_id)');
  await dataSource.query('CREATE INDEX IF NOT EXISTS seeded_ratings_run_idx ON seeded_ratings(run_id)');
  await addConstraint(dataSource, 'seeded_transactions', 'seeded_transactions_run_fk', 'FOREIGN KEY (run_id) REFERENCES seed_runs (run_id)');
  await addConstraint(dataSource, 'seeded_transactions', 'seeded_transactions_removed_run_fk', 'FOREIGN KEY (removed_by_run) REFERENCES seed_runs (run_id)');
  await addConstraint(
    dataSource,
    'seeded_transactions',
    'seeded_transactions_removal_ck',
    'CHECK ((removed_at IS NULL) = (removed_by_run IS NULL) AND (oversight_purged_at IS NULL OR removed_at IS NOT NULL))',
  );
  await dataSource.query('CREATE INDEX IF NOT EXISTS seeded_transactions_run_idx ON seeded_transactions (run_id)');
  await dataSource.query('CREATE INDEX IF NOT EXISTS seeded_transactions_open_idx ON seeded_transactions (transaction_id) WHERE removed_at IS NULL OR oversight_purged_at IS NULL');
}

// TT2 (keep identical to migrations/sql/1794355200000-Tt2AnalyticsOutbox.up.sql).
export const ANALYTICS_EVENT_TYPES_SQL =
  "('TRANSACTION_STARTED', 'TRANSACTION_HELD', 'TRANSACTION_RESUMED', 'TRANSACTION_COMPLETED', 'TRANSACTION_RESULT_COMPUTED', 'TRANSACTION_CANCELLED', 'TRANSACTION_AUTO_CLOSED')";

async function analyticsOutboxRules(dataSource) {
  await addConstraint(dataSource, 'analytics_outbox', 'analytics_outbox_version_uq', 'UNIQUE (transaction_id, event_version)');
  await addConstraint(
    dataSource,
    'analytics_outbox',
    'analytics_outbox_values_ck',
    `CHECK (event_version >= 1 AND attempts >= 0 AND event_type IN ${ANALYTICS_EVENT_TYPES_SQL})`,
  );
  await dataSource.query('CREATE INDEX IF NOT EXISTS analytics_outbox_pending_idx ON analytics_outbox (next_attempt_at, created_at) WHERE delivered_at IS NULL');
}

async function settingsRules(dataSource) {
  await addConstraint(dataSource, 'transaction_settings', 'transaction_settings_single_ck', 'CHECK (id = 1)');
  for (const column of ['auto_close_days_simple', 'auto_close_days_complex', 'auto_close_days_highly_technical']) {
    await addConstraint(
      dataSource,
      'transaction_settings',
      `transaction_settings_${column}_ck`,
      `CHECK (${column} IS NULL OR ${column} BETWEEN 1 AND 365)`,
    );
  }
  await addConstraint(dataSource, 'transaction_settings', 'transaction_settings_version_ck', 'CHECK (version >= 1)');
  await dataSource.query(DEFAULT_SETTINGS_SQL);
}

async function counterRules(dataSource) {
  // A counter label is unique within its office, ignoring letter case.
  await dataSource.query('CREATE UNIQUE INDEX IF NOT EXISTS counters_office_label_uq ON counters (office_id, lower(label))');
  await addConstraint(dataSource, 'counters', 'counters_label_ck', 'CHECK (char_length(btrim(label)) BETWEEN 1 AND 50)');
}

async function transactionRules(dataSource) {
  // Tracking numbers are unique.
  await dataSource.query('CREATE UNIQUE INDEX IF NOT EXISTS transactions_tracking_no_uq ON transactions (tracking_no)');
  // One open transaction per staff account (always) and per counter (when a counter is used).
  await dataSource.query(
    `CREATE UNIQUE INDEX IF NOT EXISTS transactions_one_open_per_staff_uq ON transactions (started_by) WHERE status IN ${OPEN_STATUSES}`,
  );
  await dataSource.query(
    `CREATE UNIQUE INDEX IF NOT EXISTS transactions_one_open_per_counter_uq ON transactions (counter_id) WHERE counter_id IS NOT NULL AND status IN ${OPEN_STATUSES}`,
  );
  // Lists and jobs.
  await dataSource.query('CREATE INDEX IF NOT EXISTS transactions_office_started_idx ON transactions (office_id, started_at DESC)');
  await dataSource.query('CREATE INDEX IF NOT EXISTS transactions_staff_started_idx ON transactions (started_by, started_at DESC)');
  await dataSource.query('CREATE INDEX IF NOT EXISTS transactions_status_idx ON transactions (status)');
  await dataSource.query('CREATE INDEX IF NOT EXISTS transactions_pending_result_idx ON transactions (status) WHERE elapsed_working_minutes IS NULL');
  await dataSource.query(`CREATE INDEX IF NOT EXISTS transactions_open_started_idx ON transactions (status, started_at) WHERE status IN ${OPEN_STATUSES}`);

  await addConstraint(
    dataSource,
    'transactions',
    'transactions_counter_fk',
    'FOREIGN KEY (counter_id) REFERENCES counters (counter_id)',
  );
  await addConstraint(
    dataSource,
    'transactions',
    'transactions_status_ck',
    "CHECK (status IN ('IN_PROGRESS', 'ON_HOLD', 'COMPLETED', 'CANCELLED', 'AUTO_CLOSED'))",
  );
  await addConstraint(
    dataSource,
    'transactions',
    'transactions_client_type_ck',
    "CHECK (client_type IN ('STUDENT', 'ALUMNI', 'EMPLOYEE', 'EXTERNAL'))",
  );
  await addConstraint(
    dataSource,
    'transactions',
    'transactions_classification_ck',
    "CHECK (service_classification IN ('SIMPLE', 'COMPLEX', 'HIGHLY_TECHNICAL'))",
  );
  await addConstraint(
    dataSource,
    'transactions',
    'transactions_standard_ck',
    'CHECK (standard_duration_days >= 0 AND standard_duration_hours >= 0 AND standard_duration_minutes >= 0)',
  );
  await addConstraint(dataSource, 'transactions', 'transactions_held_ck', 'CHECK (held_minutes >= 0)');
  await addConstraint(dataSource, 'transactions', 'transactions_version_ck', 'CHECK (version >= 1)');
  // ON_HOLD if and only if hold_started_at is set (CC022).
  await addConstraint(
    dataSource,
    'transactions',
    'transactions_hold_ck',
    "CHECK ((status = 'ON_HOLD') = (hold_started_at IS NOT NULL))",
  );
  // A cancelled transaction always keeps its reason (CC025); any reason is 1-500 characters.
  await addConstraint(
    dataSource,
    'transactions',
    'transactions_cancel_reason_ck',
    "CHECK ((status <> 'CANCELLED' OR cancel_reason IS NOT NULL) AND (cancel_reason IS NULL OR char_length(btrim(cancel_reason)) BETWEEN 1 AND 500))",
  );
  await addConstraint(
    dataSource,
    'transactions',
    'transactions_receipt_status_ck',
    "CHECK (receipt_email_status IN ('NONE', 'PENDING', 'SENT', 'FAILED') AND receipt_email_attempts >= 0)",
  );
}

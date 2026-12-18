-- REV-06 email for every notification: one row per account and notice type, saved only when the person changes the setting. A missing
-- row means the email is ON (the default), so no existing account needs a row. No foreign key (like access_requests); the code checks
-- the account. notice_type is checked in code against the shared list (ccms-shared notices), so a new notice type needs no migration.
-- Keep identical to the NotificationPreference entity.
CREATE TABLE IF NOT EXISTS notification_preferences (
    account_id uuid NOT NULL,
    notice_type text NOT NULL,
    email_enabled boolean NOT NULL,
    updated_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT notification_preferences_pkey PRIMARY KEY (account_id, notice_type)
);

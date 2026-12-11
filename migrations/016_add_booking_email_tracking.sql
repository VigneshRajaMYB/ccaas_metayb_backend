-- Track booking confirmation and 3-minute pre-meeting reminder email delivery.
ALTER TABLE demo_bookings
    ADD COLUMN IF NOT EXISTS confirmation_sent_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS reminder_sent_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS reminder_attempts INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS reminder_error TEXT;

CREATE INDEX IF NOT EXISTS demo_bookings_pending_reminder_idx
    ON demo_bookings (preferred_at)
    WHERE reminder_sent_at IS NULL;

-- The specialist's call page checks in while it is open, so a closed tab doesn't keep them "busy".
ALTER TABLE live_sessions
    ADD COLUMN IF NOT EXISTS human_last_seen_at TIMESTAMPTZ;

-- Tell listeners (the API's WebSocket push) whenever a call starts or changes status,
-- whichever process made the change (API or agent worker).
CREATE OR REPLACE FUNCTION notify_live_session_change() RETURNS trigger AS $$
BEGIN
    PERFORM pg_notify('live_sessions_changed', json_build_object('id', NEW.id, 'status', NEW.status)::text);
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS live_sessions_notify ON live_sessions;
CREATE TRIGGER live_sessions_notify
    AFTER INSERT OR UPDATE OF status ON live_sessions
    FOR EACH ROW EXECUTE FUNCTION notify_live_session_change();

-- Specialist availability for live demo handover, and the department a handover is routed to.
ALTER TABLE users
    ADD COLUMN IF NOT EXISTS agent_status VARCHAR(20) NOT NULL DEFAULT 'offline',
    ADD COLUMN IF NOT EXISTS agent_status_updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    -- Updated by the workspace while it is open; "ready" only counts while this is recent.
    ADD COLUMN IF NOT EXISTS agent_last_seen_at TIMESTAMPTZ;

ALTER TABLE live_sessions
    ADD COLUMN IF NOT EXISTS department_id INTEGER REFERENCES department_master(id);

CREATE INDEX IF NOT EXISTS live_sessions_department_status_idx ON live_sessions (department_id, status);
CREATE INDEX IF NOT EXISTS live_sessions_human_agent_idx ON live_sessions (human_agent_id, status);

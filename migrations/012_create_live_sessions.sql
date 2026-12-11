-- Live AI video demo calls (LiveKit rooms) and human handover state.
CREATE TABLE IF NOT EXISTS live_sessions (
    id UUID PRIMARY KEY,
    product_id UUID NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    room_name VARCHAR(100) NOT NULL UNIQUE,
    visitor_name VARCHAR(120) NOT NULL,
    visitor_email VARCHAR(254),
    status VARCHAR(20) NOT NULL DEFAULT 'active',
    human_request_reason VARCHAR(300),
    human_requested_at TIMESTAMPTZ,
    human_agent_id UUID REFERENCES users(id),
    human_joined_at TIMESTAMPTZ,
    started_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    ended_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS live_sessions_status_idx ON live_sessions (status);

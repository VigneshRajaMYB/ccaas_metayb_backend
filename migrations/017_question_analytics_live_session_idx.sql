-- Per-call drill-down groups questions by live_session_id; index that lookup.
CREATE INDEX IF NOT EXISTS question_analytics_live_session_idx ON question_analytics (live_session_id);

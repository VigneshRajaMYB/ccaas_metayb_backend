-- One row per question a visitor asked (live demo call, website chatbot or the
-- /knowledge/ask API), so departments can build insight reports on what is
-- asked regularly and where the agent could not answer confidently.
CREATE TABLE IF NOT EXISTS question_analytics (
    id UUID PRIMARY KEY,
    channel VARCHAR(20) NOT NULL DEFAULT 'api',
    live_session_id UUID REFERENCES live_sessions(id) ON DELETE SET NULL,
    product_id UUID REFERENCES products(id) ON DELETE SET NULL,
    department_id INTEGER REFERENCES department_master(id),
    question TEXT NOT NULL,
    category VARCHAR(40) NOT NULL DEFAULT 'general',
    was_answered BOOLEAN NOT NULL DEFAULT true,
    needs_review BOOLEAN NOT NULL DEFAULT false,
    knowledge_searched BOOLEAN NOT NULL DEFAULT true,
    top_similarity NUMERIC(5, 4),
    match_count INTEGER NOT NULL DEFAULT 0,
    answer_snippet TEXT,
    asked_by VARCHAR(120),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS question_analytics_channel_idx ON question_analytics (channel);
CREATE INDEX IF NOT EXISTS question_analytics_department_idx ON question_analytics (department_id);
CREATE INDEX IF NOT EXISTS question_analytics_product_idx ON question_analytics (product_id);
CREATE INDEX IF NOT EXISTS question_analytics_category_idx ON question_analytics (category);
CREATE INDEX IF NOT EXISTS question_analytics_needs_review_idx ON question_analytics (needs_review);
CREATE INDEX IF NOT EXISTS question_analytics_created_idx ON question_analytics (created_at);

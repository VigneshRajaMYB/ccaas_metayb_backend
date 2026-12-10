CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS knowledge_sources (
    id UUID PRIMARY KEY,
    department_id INTEGER NOT NULL REFERENCES department_master(id),
    created_by UUID REFERENCES users(id),
    root_url TEXT NOT NULL,
    status VARCHAR(32) NOT NULL DEFAULT 'pending',
    max_pages INTEGER NOT NULL DEFAULT 50,
    max_depth INTEGER NOT NULL DEFAULT 2,
    pages_crawled INTEGER NOT NULL DEFAULT 0,
    chunks_count INTEGER NOT NULL DEFAULT 0,
    error_message TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS knowledge_sources_dept_idx
    ON knowledge_sources (department_id);

CREATE TABLE IF NOT EXISTS knowledge_chunks (
    id UUID PRIMARY KEY,
    source_id UUID NOT NULL REFERENCES knowledge_sources(id) ON DELETE CASCADE,
    department_id INTEGER NOT NULL REFERENCES department_master(id),
    page_url TEXT NOT NULL,
    page_title VARCHAR(500),
    chunk_index INTEGER NOT NULL,
    content TEXT NOT NULL,
    token_estimate INTEGER NOT NULL,
    embedding vector(384) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS knowledge_chunks_source_idx
    ON knowledge_chunks (source_id);

CREATE INDEX IF NOT EXISTS knowledge_chunks_dept_idx
    ON knowledge_chunks (department_id);

CREATE INDEX IF NOT EXISTS knowledge_chunks_embedding_hnsw_idx
    ON knowledge_chunks USING hnsw (embedding vector_cosine_ops);

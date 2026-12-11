-- Products have no department, so crawls created for them store a NULL department.
ALTER TABLE knowledge_sources ALTER COLUMN department_id DROP NOT NULL;
ALTER TABLE knowledge_chunks ALTER COLUMN department_id DROP NOT NULL;

CREATE TABLE IF NOT EXISTS products (
    id UUID PRIMARY KEY,
    name VARCHAR(200) NOT NULL,
    description TEXT,
    website_url TEXT NOT NULL,
    knowledge_source_id UUID REFERENCES knowledge_sources(id) ON DELETE SET NULL,
    created_by UUID REFERENCES users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX IF NOT EXISTS products_name_lower_idx
    ON products (lower(name));

CREATE INDEX IF NOT EXISTS products_knowledge_source_idx
    ON products (knowledge_source_id);

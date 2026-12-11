-- "Demo later" requests from website visitors.
CREATE TABLE IF NOT EXISTS demo_bookings (
    id UUID PRIMARY KEY,
    product_id UUID NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    name VARCHAR(120) NOT NULL,
    email VARCHAR(254) NOT NULL,
    phone VARCHAR(40),
    preferred_at TIMESTAMPTZ NOT NULL,
    timezone VARCHAR(64),
    notes TEXT,
    status VARCHAR(20) NOT NULL DEFAULT 'new',
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS demo_bookings_product_idx ON demo_bookings (product_id);
CREATE INDEX IF NOT EXISTS demo_bookings_preferred_idx ON demo_bookings (preferred_at);

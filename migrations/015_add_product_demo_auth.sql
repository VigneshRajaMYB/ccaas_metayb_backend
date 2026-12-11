ALTER TABLE products
    ADD COLUMN IF NOT EXISTS demo_auth_required BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS demo_login_url TEXT,
    ADD COLUMN IF NOT EXISTS demo_auth_email VARCHAR(254),
    ADD COLUMN IF NOT EXISTS demo_auth_password_encrypted TEXT;

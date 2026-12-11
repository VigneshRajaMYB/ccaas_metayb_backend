import { readFile } from 'node:fs/promises';
import { createDbPool } from '../src/config/db.js';

const migrations = [
  '../migrations/001_create_users.sql',
  '../migrations/002_create_role_master.sql',
  '../migrations/003_create_department_master.sql',
  '../migrations/004_create_user_role_mapping.sql',
  '../migrations/005_create_user_department_mapping.sql',
  '../migrations/006_create_revoked_tokens.sql',
  '../migrations/007_create_refresh_tokens.sql',
  '../migrations/008_create_knowledge_tables.sql',
  '../migrations/009_create_products.sql',
  '../migrations/010_create_knowledge_pages.sql',
  '../migrations/011_create_demo_bookings.sql',
  '../migrations/012_create_live_sessions.sql',
  '../migrations/013_add_agent_status_and_session_department.sql',
  '../migrations/014_create_question_analytics.sql',
  '../migrations/015_add_product_demo_auth.sql',
  '../migrations/014_live_session_heartbeat_and_notify.sql',
  '../migrations/016_add_booking_email_tracking.sql',
  '../migrations/017_question_analytics_live_session_idx.sql',
];
const db = createDbPool();

try {
  for (const migration of migrations) {
    await db.query(await readFile(new URL(migration, import.meta.url), 'utf8'));
    console.log(`Applied ${migration}`);
  }
} finally {
  await db.end();
}

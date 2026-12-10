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

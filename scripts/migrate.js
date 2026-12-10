import { readFile } from 'node:fs/promises';
import { createDbPool } from '../src/config/db.js';

const migration = new URL('../migrations/001_create_users.sql', import.meta.url);
const db = createDbPool();

try {
  await db.query(await readFile(migration, 'utf8'));
  console.log('Users migration applied');
} finally {
  await db.end();
}

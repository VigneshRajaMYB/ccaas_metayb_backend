import { defineConfig } from 'drizzle-kit';
import { readDbConfig } from './src/config/db.js';

const db = readDbConfig();

export default defineConfig({
  schema: './src/db/schema.js',
  out: './migrations',
  dialect: 'postgresql',
  dbCredentials: {
    host: db.host,
    port: db.port,
    user: db.user,
    password: db.password,
    database: db.database,
    ssl: db.ssl,
  },
});

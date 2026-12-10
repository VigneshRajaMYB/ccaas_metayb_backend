import './env.js';
import pg from 'pg';
import { z } from 'zod';

const dbEnv = z.object({
  DB_USER: z.string().min(1),
  DB_PASSWORD: z.string().min(1),
  DB_IP: z.string().min(1),
  DB_PORT: z.coerce.number().int().min(1).max(65535).default(5432),
  DB_DATABASE: z.string().min(1),
  DB_DIALECT: z.literal('postgres').default('postgres'),
  DB_SSL_REQUIRED: z.enum(['true', 'false']).default('false'),
});

export function readDbConfig() {
  const config = dbEnv.parse(process.env);
  return {
    user: config.DB_USER,
    password: config.DB_PASSWORD,
    host: config.DB_IP,
    port: config.DB_PORT,
    database: config.DB_DATABASE,
    ssl: config.DB_SSL_REQUIRED === 'true',
  };
}

export function createDbPool() {
  const config = readDbConfig();
  return new pg.Pool({
    ...config,
    connectionTimeoutMillis: 15000,
  });
}

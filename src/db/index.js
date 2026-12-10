import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from './schema.js';

/**
 * Create a Drizzle ORM instance bound to a PostgreSQL pool with the full schema.
 */
export function createOrm(dbPool) {
  return drizzle(dbPool, { schema });
}

export * from './schema.js';

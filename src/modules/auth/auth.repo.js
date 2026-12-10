import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { users } from './auth.db-schema.js';

export function createAuthRepo(db) {
  const orm = drizzle(db);
  return {
    async createUser({ email, passwordHash }) {
      const [user] = await orm.insert(users)
        .values({ id: randomUUID(), email, password_hash: passwordHash })
        .onConflictDoNothing({ target: users.email })
        .returning({ id: users.id, email: users.email, created_at: users.created_at });
      return user;
    },

    async findUserByEmail(email) {
      const [user] = await orm.select().from(users).where(eq(users.email, email)).limit(1);
      return user;
    },
  };
}

import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { userDepartmentMapping, userRoleMapping, users } from '../../db/schema.js';

export function createAuthRepo(db) {
  const orm = drizzle(db);
  return {
    async createUser({ email, passwordHash, roleId, departmentId }) {
      return orm.transaction(async (tx) => {
        const [user] = await tx.insert(users)
          .values({ id: randomUUID(), email, password_hash: passwordHash })
          .onConflictDoNothing({ target: users.email })
          .returning({ id: users.id, email: users.email, created_at: users.created_at });

        if (!user) return user;

        await tx.insert(userRoleMapping).values({ user_id: user.id, role_id: roleId });
        await tx.insert(userDepartmentMapping).values({ user_id: user.id, department_id: departmentId });

        return user;
      });
    },

    async findUserByEmail(email) {
      const [user] = await orm.select().from(users).where(eq(users.email, email)).limit(1);
      return user;
    },
  };
}

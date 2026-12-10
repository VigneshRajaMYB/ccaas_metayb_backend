import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
// import { createOrm} from '../../db/index.js';
// import { drizzle } from 'drizzle-orm/node-postgres';
// import { refreshTokens, revokedTokens, userDepartmentMapping, userRoleMapping, users } from '../../db/schema.js';
import { createOrm, refreshTokens, revokedTokens, userDepartmentMapping, userRoleMapping, users } from '../../db/index.js';

export function createAuthRepo(db) {
  const orm = createOrm(db);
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

    async revokeToken({ jti, expiresAt }) {
      await orm.insert(revokedTokens)
        .values({ jti, expires_at: expiresAt })
        .onConflictDoNothing({ target: revokedTokens.jti });
    },

    async isTokenRevoked(jti) {
      const [row] = await orm.select({ jti: revokedTokens.jti })
        .from(revokedTokens)
        .where(eq(revokedTokens.jti, jti))
        .limit(1);
      return Boolean(row);
    },

    async saveRefreshToken({ jti, userId, expiresAt }) {
      await orm.insert(refreshTokens).values({ jti, user_id: userId, expires_at: expiresAt });
    },

    async findRefreshToken(jti) {
      const [row] = await orm.select().from(refreshTokens).where(eq(refreshTokens.jti, jti)).limit(1);
      return row;
    },

    async revokeRefreshToken(jti) {
      await orm.update(refreshTokens).set({ revoked_at: new Date() }).where(eq(refreshTokens.jti, jti));
    },
  };
}

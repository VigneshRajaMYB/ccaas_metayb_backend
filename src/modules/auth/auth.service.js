import { hashPassword, verifyPassword } from './password.js';

function publicUser(user) {
  return { id: user.id, email: user.email, createdAt: user.created_at.toISOString() };
}

function authUser(user, { role, department }) {
  return {
    ...publicUser(user),
    role: role?.name ? role.name.toUpperCase() : null,
    roleId: role?.id ?? null,
    department: department?.name ?? null,
    departmentId: department?.id ?? null,
    agentStatus: user.agent_status ?? 'offline',
  };
}

export function createAuthService(repo) {
  return {
    async register({ email, password, roleId, departmentId }) {
      const passwordHash = await hashPassword(password);
      const user = await repo.createUser({
        email: email.toLowerCase(),
        passwordHash,
        roleId,
        departmentId,
      });

      if (!user) throw Object.assign(new Error('Email is already registered'), { statusCode: 409 });
      return publicUser(user);
    },

    async login({ email, password }) {
      const user = await repo.findUserByEmail(email.toLowerCase());
      const passwordMatches = await verifyPassword(password, user?.password_hash);

      if (!user || !passwordMatches) {
        throw Object.assign(new Error('Invalid email or password'), { statusCode: 401 });
      }
      // Every sign-in starts unavailable for live calls until the specialist picks "ready".
      await repo.setAgentStatus(user.id, 'offline');
      return authUser({ ...user, agent_status: 'offline' }, await repo.findUserAccess(user.id));
    },

    async setAgentStatus(userId, status) {
      await repo.setAgentStatus(userId, status);
      return { agentStatus: status };
    },

    async getProfile(userId) {
      const user = await repo.findUserById(userId);
      if (!user) throw Object.assign(new Error('User not found'), { statusCode: 401 });
      return authUser(user, await repo.findUserAccess(user.id));
    },

    async logout({ userId, jti, expiresAt, refreshJti }) {
      await repo.revokeToken({ jti, expiresAt });
      if (userId) await repo.setAgentStatus(userId, 'offline');
      if (refreshJti) await repo.revokeRefreshToken(refreshJti);
    },

    async saveRefreshToken({ jti, userId, expiresAt }) {
      await repo.saveRefreshToken({ jti, userId, expiresAt });
    },

    async refresh({ jti }) {
      const token = await repo.findRefreshToken(jti);
      const isValid = token && !token.revoked_at && token.expires_at > new Date();

      if (!isValid) {
        throw Object.assign(new Error('Invalid or expired refresh token'), { statusCode: 401 });
      }

      await repo.revokeRefreshToken(jti);
      return { userId: token.user_id };
    },
  };
}

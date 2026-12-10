import { hashPassword, verifyPassword } from './password.js';

function publicUser(user) {
  return { id: user.id, email: user.email, createdAt: user.created_at.toISOString() };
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
      return publicUser(user);
    },
  };
}

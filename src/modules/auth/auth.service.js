import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const deriveKey = promisify(scrypt);
const keyLength = 64;
const dummyHash = `${randomBytes(16).toString('hex')}:${Buffer.alloc(keyLength).toString('hex')}`;

function publicUser(user) {
  return { id: user.id, email: user.email, createdAt: user.created_at.toISOString() };
}

export function createAuthService(repo) {
  return {
    async register({ email, password, roleId, departmentId }) {
      const salt = randomBytes(16).toString('hex');
      const key = await deriveKey(password, salt, keyLength);
      const user = await repo.createUser({
        email: email.toLowerCase(),
        passwordHash: `${salt}:${key.toString('hex')}`,
        roleId,
        departmentId,
      });

      if (!user) throw Object.assign(new Error('Email is already registered'), { statusCode: 409 });
      return publicUser(user);
    },

    async login({ email, password }) {
      const user = await repo.findUserByEmail(email.toLowerCase());
      const [salt, storedKey] = (user?.password_hash ?? dummyHash).split(':');
      const key = await deriveKey(password, salt, keyLength);
      const passwordMatches = timingSafeEqual(key, Buffer.from(storedKey, 'hex'));

      if (!user || !passwordMatches) {
        throw Object.assign(new Error('Invalid email or password'), { statusCode: 401 });
      }
      return publicUser(user);
    },

    async logout({ jti, expiresAt, refreshJti }) {
      await repo.revokeToken({ jti, expiresAt });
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

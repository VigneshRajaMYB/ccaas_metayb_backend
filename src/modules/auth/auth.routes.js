import { randomUUID } from 'node:crypto';
import { createAuthRepo } from './auth.repo.js';
import { z } from 'zod';
import {
  agentStatusSchema,
  authUserSchema,
  errorSchema,
  loginResponseSchema,
  loginSchema,
  logoutSchema,
  refreshRequestSchema,
  refreshResponseSchema,
  registerSchema,
  userSchema,
} from './auth.schema.js';
import { createAuthService } from './auth.service.js';

const REFRESH_TOKEN_EXPIRES_IN = '7d';
const REFRESH_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export async function authRoutes(app, { db, rateLimit }) {
  const auth = createAuthService(createAuthRepo(db));

  async function issueTokens(reply, userId) {
    const accessToken = await reply.jwtSign({ sub: userId, jti: randomUUID(), typ: 'access' });

    const refreshJti = randomUUID();
    const refreshToken = await reply.jwtSign(
      { sub: userId, jti: refreshJti, typ: 'refresh' },
      { expiresIn: REFRESH_TOKEN_EXPIRES_IN }
    );
    await auth.saveRefreshToken({
      jti: refreshJti,
      userId,
      expiresAt: new Date(Date.now() + REFRESH_TOKEN_TTL_MS),
    });

    return { accessToken, refreshToken };
  }

  app.post('/register', {
    schema: {
      tags: ['Auth'],
      summary: 'Register a user',
      body: registerSchema,
      response: { 201: userSchema, 400: errorSchema, 409: errorSchema },
    },
  }, async (request, reply) => {
    const user = await auth.register(request.body);
    return reply.code(201).send(user);
  });

  app.post('/login', {
    config: {
      // Brute-force protection: limit attempts per IP + email. Runs at preHandler
      // so the parsed body (email) is available to build the key.
      rateLimit: {
        max: rateLimit.loginMax,
        timeWindow: rateLimit.timeWindow,
        hook: 'preHandler',
        keyGenerator: (request) => `login:${request.ip}:${String(request.body?.email ?? '').toLowerCase()}`,
      },
    },
    schema: {
      tags: ['Auth'],
      summary: 'Sign in and get an access token',
      body: loginSchema,
      response: { 200: loginResponseSchema, 400: errorSchema, 401: errorSchema, 429: errorSchema },
    },
  }, async (request, reply) => {
    const user = await auth.login(request.body);
    const { accessToken, refreshToken } = await issueTokens(reply, user.id);
    return { accessToken, refreshToken, user };
  });

  app.post('/refresh', {
    schema: {
      tags: ['Auth'],
      summary: 'Exchange a refresh token for a new access and refresh token',
      body: refreshRequestSchema,
      response: { 200: refreshResponseSchema, 401: errorSchema },
    },
  }, async (request, reply) => {
    let payload;
    try {
      payload = await app.jwt.verify(request.body.refreshToken);
    } catch {
      throw Object.assign(new Error('Invalid or expired refresh token'), { statusCode: 401 });
    }
    if (payload.typ !== 'refresh') {
      throw Object.assign(new Error('Invalid or expired refresh token'), { statusCode: 401 });
    }

    const { userId } = await auth.refresh({ jti: payload.jti });
    return issueTokens(reply, userId);
  });

  app.get('/me', {
    preHandler: app.authenticate,
    schema: {
      tags: ['Auth'],
      summary: 'Get the signed-in user with role and department',
      security: [{ bearerAuth: [] }],
      response: { 200: authUserSchema, 401: errorSchema },
    },
  }, async (request) => auth.getProfile(request.user.sub));

  app.patch('/me/status', {
    preHandler: app.authenticate,
    schema: {
      tags: ['Auth'],
      summary: 'Set live call availability (ready, busy or offline)',
      security: [{ bearerAuth: [] }],
      body: agentStatusSchema,
      response: {
        200: z.object({ agentStatus: z.enum(['ready', 'busy', 'offline']) }),
        400: errorSchema,
        401: errorSchema,
      },
    },
  }, async (request) => auth.setAgentStatus(request.user.sub, request.body.status));

  app.post('/logout', {
    preHandler: app.authenticate,
    schema: {
      tags: ['Auth'],
      summary: 'Revoke the current access token, and the refresh token if provided',
      security: [{ bearerAuth: [] }],
      body: logoutSchema,
      response: { 401: errorSchema },
    },
  }, async (request, reply) => {
    await auth.logout({
      userId: request.user.sub,
      jti: request.user.jti,
      expiresAt: new Date(request.user.exp * 1000),
      refreshJti: request.body?.refreshToken
        ? (await app.jwt.verify(request.body.refreshToken)).jti
        : undefined,
    });
    return reply.code(204).send();
  });
}

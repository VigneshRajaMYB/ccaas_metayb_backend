import cors from '@fastify/cors';
import jwt from '@fastify/jwt';
import rateLimit from '@fastify/rate-limit';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import Fastify from 'fastify';
import { jsonSchemaTransform, serializerCompiler, validatorCompiler } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { createAuthRepo } from './modules/auth/auth.repo.js';
import { authRoutes } from './modules/auth/auth.routes.js';
import { knowledgeRoutes } from './modules/knowledge/knowledge.routes.js';
import { livekitRoutes } from './modules/livekit/livekit.routes.js';

export const DEFAULT_RATE_LIMIT = { timeWindow: '15 minutes', max: 100, loginMax: 5 };

export function buildApp({
  db,
  jwtSecret,
  corsOrigins = [],
  trustProxy = false,
  rateLimit: rateLimitConfig = DEFAULT_RATE_LIMIT,
  knowledgeClients,
  logger = true,
  knowledgeClients,
}) {
  // trustProxy makes request.ip the real client IP behind a proxy (e.g. Render).
  const app = Fastify({ logger, trustProxy });
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  app.register(cors, {
    origin: corsOrigins,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'Accept'],
  });

  // Per-IP limit on every route; stricter per-route limits (e.g. login) override it.
  app.register(rateLimit, {
    global: true,
    max: rateLimitConfig.max,
    timeWindow: rateLimitConfig.timeWindow,
  });

  app.register(swagger, {
    openapi: {
      openapi: '3.1.0',
      info: { title: 'CCaaS Metayb API', version: '1.0.0' },
      tags: [{ name: 'Health' }, { name: 'Auth' }, { name: 'Knowledge' }, { name: 'LiveKit' }],
      components: {
        securitySchemes: {
          bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
        },
      },
    },
    transform: jsonSchemaTransform,
  });
  app.register(swaggerUi, { routePrefix: '/docs' });
  app.register(jwt, { secret: jwtSecret, sign: { expiresIn: '1h' } });

  const authRepo = createAuthRepo(db);
  app.decorate('authenticate', async function authenticate(request, reply) {
    try {
      await request.jwtVerify();
    } catch {
      return reply.code(401).send({
        statusCode: 401,
        error: 'Unauthorized',
        message: 'Invalid or missing access token',
      });
    }

    if (request.user.typ !== 'access') {
      return reply.code(401).send({
        statusCode: 401,
        error: 'Unauthorized',
        message: 'Invalid or missing access token',
      });
    }

    if (await authRepo.isTokenRevoked(request.user.jti)) {
      return reply.code(401).send({
        statusCode: 401,
        error: 'Unauthorized',
        message: 'Token has been revoked',
      });
    }
  });

  app.register(async function healthRoutes(routes) {
    routes.get('/health', {
      schema: {
        tags: ['Health'],
        summary: 'Check API and database readiness',
        response: {
          200: z.object({ status: z.literal('ok') }),
          503: z.object({ status: z.literal('unavailable') }),
        },
      },
    }, async (request, reply) => {
      try {
        await db.query('SELECT 1');
        return { status: 'ok' };
      } catch (error) {
        request.log.error({ err: error }, 'Database health check failed');
        return reply.code(503).send({ status: 'unavailable' });
      }
    });
  });

  app.register(authRoutes, { prefix: '/api/auth', db, rateLimit: rateLimitConfig });
  app.register(knowledgeRoutes, { prefix: '/api/knowledge', db, knowledgeClients });
  app.register(livekitRoutes, { prefix: '/api/livekit' });
  return app;
}

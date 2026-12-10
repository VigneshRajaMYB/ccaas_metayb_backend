import jwt from '@fastify/jwt';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import Fastify from 'fastify';
import { jsonSchemaTransform, serializerCompiler, validatorCompiler } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { authRoutes } from './modules/auth/auth.routes.js';

export function buildApp({ db, jwtSecret, logger = true }) {
  const app = Fastify({ logger });
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  app.register(swagger, {
    openapi: {
      openapi: '3.1.0',
      info: { title: 'CCaaS Metayb API', version: '1.0.0' },
      tags: [{ name: 'Health' }, { name: 'Auth' }],
    },
    transform: jsonSchemaTransform,
  });
  app.register(swaggerUi, { routePrefix: '/docs' });
  app.register(jwt, { secret: jwtSecret, sign: { expiresIn: '1h' } });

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

  app.register(authRoutes, { prefix: '/api/auth', db });
  return app;
}

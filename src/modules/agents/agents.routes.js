import { z } from 'zod';
import { createAuthRepo } from '../auth/auth.repo.js';
import { errorSchema } from '../auth/auth.schema.js';
import { createAgentsRepo } from './agents.repo.js';
import {
  agentOptionsResponseSchema,
  agentParamsSchema,
  agentSchema,
  createAgentSchema,
  listAgentsQuerySchema,
  updateAgentSchema,
} from './agents.schema.js';
import { createAgentsService } from './agents.service.js';

export async function agentsRoutes(app, { db }) {
  const authRepo = createAuthRepo(db);
  const service = createAgentsService(createAgentsRepo(db));

  async function requireAdmin(request, reply) {
    await app.authenticate(request, reply);
    if (reply.sent) return;

    const access = await authRepo.findUserAccess(request.user.sub);
    if (String(access?.role?.name || '').toUpperCase() !== 'ADMIN') {
      return reply.code(403).send({
        statusCode: 403,
        error: 'Forbidden',
        message: 'Only admins can manage agents',
      });
    }
  }

  const adminOnly = { preHandler: requireAdmin };

  app.get('/options', {
    ...adminOnly,
    schema: {
      tags: ['Agents'],
      summary: 'List active roles and departments for agent assignment',
      security: [{ bearerAuth: [] }],
      response: { 200: agentOptionsResponseSchema, 401: errorSchema, 403: errorSchema },
    },
  }, async () => service.listOptions());

  app.get('/', {
    ...adminOnly,
    schema: {
      tags: ['Agents'],
      summary: 'List all team members/agents with role, department, and status',
      security: [{ bearerAuth: [] }],
      querystring: listAgentsQuerySchema,
      response: {
        200: z.object({ agents: z.array(agentSchema) }),
        400: errorSchema,
        401: errorSchema,
        403: errorSchema,
      },
    },
  }, async (request) => ({ agents: await service.list(request.query) }));

  app.get('/:id', {
    ...adminOnly,
    schema: {
      tags: ['Agents'],
      summary: 'Get a single agent by ID',
      security: [{ bearerAuth: [] }],
      params: agentParamsSchema,
      response: { 200: agentSchema, 401: errorSchema, 403: errorSchema, 404: errorSchema },
    },
  }, async (request) => service.get(request.params.id));

  app.post('/', {
    ...adminOnly,
    schema: {
      tags: ['Agents'],
      summary: 'Create a new agent or admin account',
      security: [{ bearerAuth: [] }],
      body: createAgentSchema,
      response: {
        201: agentSchema,
        400: errorSchema,
        401: errorSchema,
        403: errorSchema,
        409: errorSchema,
      },
    },
  }, async (request, reply) => {
    const agent = await service.create(request.body);
    return reply.code(201).send(agent);
  });

  app.patch('/:id', {
    ...adminOnly,
    schema: {
      tags: ['Agents'],
      summary: 'Update an agent email, password, role, department, or status',
      security: [{ bearerAuth: [] }],
      params: agentParamsSchema,
      body: updateAgentSchema,
      response: {
        200: agentSchema,
        400: errorSchema,
        401: errorSchema,
        403: errorSchema,
        404: errorSchema,
        409: errorSchema,
      },
    },
  }, async (request) => service.update(request.params.id, request.body, { requesterId: request.user.sub }));

  app.delete('/:id', {
    ...adminOnly,
    schema: {
      tags: ['Agents'],
      summary: 'Delete an agent account',
      security: [{ bearerAuth: [] }],
      params: agentParamsSchema,
      response: {
        401: errorSchema,
        403: errorSchema,
        404: errorSchema,
        409: errorSchema,
      },
    },
  }, async (request, reply) => {
    await service.remove(request.params.id, { requesterId: request.user.sub });
    return reply.code(204).send();
  });
}

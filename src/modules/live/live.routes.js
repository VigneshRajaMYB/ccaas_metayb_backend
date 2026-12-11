import { WS_PROTOCOL } from './live.events.js';
import { z } from 'zod';
import { errorSchema } from '../auth/auth.schema.js';

export const liveSessionSchema = z.object({
  id: z.uuid(),
  productId: z.uuid(),
  productName: z.string(),
  roomName: z.string(),
  visitorName: z.string(),
  visitorEmail: z.string().nullable(),
  status: z.string(),
  humanRequestReason: z.string().nullable(),
  humanRequestedAt: z.iso.datetime().nullable(),
  humanAgentEmail: z.string().nullable(),
  humanJoinedAt: z.iso.datetime().nullable(),
  departmentId: z.int().nullable(),
  departmentName: z.string().nullable(),
  startedAt: z.iso.datetime().nullable(),
  endedAt: z.iso.datetime().nullable(),
});

const paramsSchema = z.strictObject({ id: z.uuid() });

const queueQuerySchema = z.strictObject({
  status: z
    .string()
    .default('human_requested,human_joined,active')
    .transform((value) => value.split(',').map((s) => s.trim()))
    .pipe(z.array(z.enum(['active', 'human_requested', 'human_joined', 'ended'])).min(1)),
});

/**
 * Team routes (login required): the human handover queue, joining and ending calls.
 */
export async function liveSessionsRoutes(app, { live, liveEvents, corsOrigins = [], findUser, rateLimit }) {
  // The workspace polls these every few seconds, which would exhaust the shared per-IP
  // limit (and colleagues behind the same office IP). Limit them per signed-in user.
  // The token is only decoded here; the route's authenticate hook still verifies it.
  const pollLimit = (name) => ({
    rateLimit: {
      max: rateLimit?.pollMax ?? 1200,
      timeWindow: rateLimit?.timeWindow ?? '15 minutes',
      keyGenerator: (request) => {
        const token = request.headers.authorization?.replace(/^Bearer\s+/i, '');
        const sub = token ? app.jwt.decode(token)?.sub : null;
        return `${name}:${sub ?? request.ip}`;
      },
    },
  });

  // Real-time push for the specialists' workspaces: "a call changed, refetch your list".
  app.get('/events', {
    websocket: true,
    schema: { hide: true },
    preValidation: async (request, reply) => {
      const origin = request.headers.origin;
      if (origin && corsOrigins.length && !corsOrigins.includes(origin)) {
        return reply.code(403).send({ statusCode: 403, error: 'Forbidden', message: 'Origin not allowed' });
      }
      // Protocols offered: "metamate.v1, <access token>".
      const offered = String(request.headers['sec-websocket-protocol'] ?? '')
        .split(',')
        .map((p) => p.trim());
      const token = offered.includes(WS_PROTOCOL) ? offered.find((p) => p && p !== WS_PROTOCOL) : null;
      if (token) request.headers.authorization = `Bearer ${token}`;
    },
    preHandler: app.authenticate,
  }, (socket) => {
    if (liveEvents) liveEvents.add(socket);
    else socket.close(1011, 'Unavailable');
  });

  app.get('/', {
    config: pollLimit('queue'),
    preHandler: app.authenticate,
    schema: {
      tags: ['Live demos'],
      summary: 'Live demo calls, e.g. those waiting for a human',
      security: [{ bearerAuth: [] }],
      querystring: queueQuerySchema,
      response: { 200: z.object({ sessions: z.array(liveSessionSchema) }), 401: errorSchema },
    },
  }, async (request) => ({ sessions: await live.listQueue(request.query.status) }));

  app.get('/incoming', {
    config: pollLimit('incoming'),
    preHandler: app.authenticate,
    schema: {
      tags: ['Live demos'],
      summary: "Calls waiting for the signed-in specialist (their departments, while they are ready). Poll it: it also keeps 'ready' alive",
      security: [{ bearerAuth: [] }],
      response: {
        200: z.object({
          agentStatus: z.enum(['ready', 'busy', 'offline']),
          inCall: z.boolean(),
          sessions: z.array(liveSessionSchema),
        }),
        401: errorSchema,
      },
    },
  }, async (request) => live.listIncoming(request.user.sub));

  app.post('/:id/join', {
    preHandler: app.authenticate,
    schema: {
      tags: ['Live demos'],
      summary: 'Join a live demo call as a human specialist',
      security: [{ bearerAuth: [] }],
      params: paramsSchema,
      response: {
        200: z.object({ livekitUrl: z.string(), participantToken: z.string(), session: liveSessionSchema }),
        401: errorSchema,
        404: errorSchema,
        409: errorSchema,
      },
    },
  }, async (request) => {
    const user = await findUser(request.user.sub);
    if (!user) throw Object.assign(new Error('User not found'), { statusCode: 401 });
    return live.joinAsHuman(request.params.id, { id: user.id, email: user.email });
  });

  app.post('/:id/heartbeat', {
    preHandler: app.authenticate,
    config: pollLimit('heartbeat'),
    schema: {
      tags: ['Live demos'],
      summary: "The specialist's call page is still open (sent every 20 seconds)",
      security: [{ bearerAuth: [] }],
      params: paramsSchema,
      response: { 401: errorSchema, 409: errorSchema },
    },
  }, async (request, reply) => {
    await live.heartbeat(request.params.id, request.user.sub);
    return reply.code(204).send();
  });

  app.post('/:id/end', {
    preHandler: app.authenticate,
    schema: {
      tags: ['Live demos'],
      summary: 'End a live demo call for everyone',
      security: [{ bearerAuth: [] }],
      params: paramsSchema,
      response: { 401: errorSchema, 404: errorSchema },
    },
  }, async (request, reply) => {
    await live.endSession(request.params.id);
    return reply.code(204).send();
  });
}

/**
 * LiveKit Cloud webhook: marks sessions ended when their room closes.
 * Configure the URL `<api>/api/livekit/webhook` in the LiveKit Cloud project settings.
 */
export async function livekitWebhookRoutes(app, { live, getLiveKit }) {
  app.addContentTypeParser('application/webhook+json', { parseAs: 'string' }, (_req, body, done) => done(null, body));

  app.post('/webhook', {
    config: { rateLimit: false },
    schema: { hide: true },
  }, async (request, reply) => {
    let event;
    try {
      event = await getLiveKit().receiveWebhook(String(request.body), request.headers.authorization);
    } catch {
      return reply.code(401).send({ statusCode: 401, error: 'Unauthorized', message: 'Invalid webhook signature' });
    }
    await live.handleWebhookEvent(event);
    return reply.code(200).send({ ok: true });
  });
}

import cors from "@fastify/cors";
import jwt from "@fastify/jwt";
import rateLimit from "@fastify/rate-limit";
import swagger from "@fastify/swagger";
import swaggerUi from "@fastify/swagger-ui";
import websocket from "@fastify/websocket";
import Fastify from "fastify";
import {
  jsonSchemaTransform,
  serializerCompiler,
  validatorCompiler,
} from "fastify-type-provider-zod";
import { z } from "zod";
import { createAnalyticsRepo } from "./modules/analytics/analytics.repo.js";
import { analyticsRoutes } from "./modules/analytics/analytics.routes.js";
import { createAnalyticsService } from "./modules/analytics/analytics.service.js";
import { createAuthRepo } from "./modules/auth/auth.repo.js";
import { authRoutes } from "./modules/auth/auth.routes.js";
import { agentsRoutes } from "./modules/agents/agents.routes.js";
import { knowledgeRoutes } from "./modules/knowledge/knowledge.routes.js";
import { readMailConfig } from "./config/mail.js";
import { bookingsRoutes } from "./modules/bookings/bookings.routes.js";
import { createBookingsRepo } from "./modules/bookings/bookings.repo.js";
import { createBookingMailer } from "./modules/bookings/booking-mailer.js";
import { createBookingScheduler } from "./modules/bookings/booking-scheduler.js";
import { createMailtrapClient } from "./modules/bookings/mailtrap.client.js";
import { demoRoutes } from "./modules/demo/demo.routes.js";
import { createDemoLinkCipher, createTextCipher } from "./modules/demo/demo-link.js";
import { readLiveKitConfig } from "./config/livekit.js";
import { createLiveKitClient } from "./modules/live/livekit.client.js";
import { createLiveRepo } from "./modules/live/live.repo.js";
import {
  livekitWebhookRoutes,
  liveSessionsRoutes,
} from "./modules/live/live.routes.js";
import { createLiveService } from "./modules/live/live.service.js";
import { createLiveEvents, WS_PROTOCOL } from "./modules/live/live.events.js";
import { productsRoutes } from "./modules/products/products.routes.js";

export const DEFAULT_RATE_LIMIT = {
  timeWindow: "15 minutes",
  max: 100,
  loginMax: 5,
  widgetMax: 20,
  liveSessionMax: 10,
};

export function buildApp({
  db,
  jwtSecret,
  demoLinkSecret = jwtSecret,
  corsOrigins = [],
  trustProxy = false,
  rateLimit: rateLimitConfig = DEFAULT_RATE_LIMIT,
  logger = true,
  knowledgeClients,
  maxLiveDemos = 3,
  maxCallMinutes = 12,
  livekit: livekitOverride,
  mailConfig: mailConfigOverride,
  mailClient: mailClientOverride,
  enableBookingScheduler = true,
}) {
  // trustProxy makes request.ip the real client IP behind a proxy (e.g. Render).
  const app = Fastify({ logger, trustProxy });
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  app.register(cors, {
    origin: corsOrigins,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "Accept"],
  });

  // WebSockets (live call push). The browser offers our protocol name plus its access
  // token as protocols; we answer with the protocol name only.
  app.register(websocket, {
    options: {
      maxPayload: 4096,
      handleProtocols: (protocols) => (protocols.has(WS_PROTOCOL) ? WS_PROTOCOL : false),
    },
  });

  // Per-IP limit on every route; stricter per-route limits (e.g. login) override it.
  app.register(rateLimit, {
    global: true,
    max: rateLimitConfig.max,
    timeWindow: rateLimitConfig.timeWindow,
  });

  app.register(swagger, {
    openapi: {
      openapi: "3.1.0",
      info: { title: "CCaaS Metayb API", version: "1.0.0" },
      tags: [
        { name: "Health" },
        { name: "Auth" },
        { name: "Agents" },
        { name: "Knowledge" },
        { name: "Products" },
        { name: "Demo" },
        { name: "Bookings" },
        { name: "Live demos" },
        { name: "Analytics" },
      ],
      components: {
        securitySchemes: {
          bearerAuth: { type: "http", scheme: "bearer", bearerFormat: "JWT" },
        },
      },
    },
    transform: jsonSchemaTransform,
  });
  app.register(swaggerUi, { routePrefix: "/docs" });
  app.register(jwt, { secret: jwtSecret, sign: { expiresIn: "1h" } });

  const authRepo = createAuthRepo(db);
  app.decorate("authenticate", async function authenticate(request, reply) {
    try {
      await request.jwtVerify();
    } catch {
      return reply.code(401).send({
        statusCode: 401,
        error: "Unauthorized",
        message: "Invalid or missing access token",
      });
    }

    if (request.user.typ !== "access") {
      return reply.code(401).send({
        statusCode: 401,
        error: "Unauthorized",
        message: "Invalid or missing access token",
      });
    }

    if (await authRepo.isTokenRevoked(request.user.jti)) {
      return reply.code(401).send({
        statusCode: 401,
        error: "Unauthorized",
        message: "Token has been revoked",
      });
    }
  });

  app.register(async function healthRoutes(routes) {
    routes.get(
      "/health",
      {
        schema: {
          tags: ["Health"],
          summary: "Check API and database readiness",
          response: {
            200: z.object({ status: z.literal("ok") }),
            503: z.object({ status: z.literal("unavailable") }),
          },
        },
      },
      async (request, reply) => {
        try {
          await db.query("SELECT 1");
          return { status: "ok" };
        } catch (error) {
          request.log.error({ err: error }, "Database health check failed");
          return reply.code(503).send({ status: "unavailable" });
        }
      },
    );
  });

  app.register(authRoutes, {
    prefix: "/api/auth",
    db,
    rateLimit: rateLimitConfig,
  });
  app.register(agentsRoutes, {
    prefix: "/api/agents",
    db,
  });
  const analytics = createAnalyticsService({ repo: createAnalyticsRepo(db) });

  app.register(knowledgeRoutes, {
    prefix: "/api/knowledge",
    db,
    knowledgeClients,
    analytics,
  });
  app.register(analyticsRoutes, { prefix: "/api/analytics", analytics });
  const demoLink = createDemoLinkCipher(demoLinkSecret);
  const demoAuthCipher = createTextCipher(demoLinkSecret, "metamate-demo-auth");

  // LiveKit is created on first use, so the rest of the API runs without LiveKit settings.
  let livekitClient = livekitOverride ?? null;
  const getLiveKit = () =>
    (livekitClient ??= createLiveKitClient(readLiveKitConfig()));
  const live = createLiveService({
    // A call can't last longer than the limit, so after it (plus a little slack) it no longer holds a slot.
    repo: createLiveRepo(db, { staleAfterMs: (maxCallMinutes + 3) * 60_000 }),
    getLiveKit,
    sessionLink: createDemoLinkCipher(demoLinkSecret, "metamate-live-session"),
    productLink: demoLink,
    maxLiveDemos,
    analytics,
    maxCallMinutes,
    logger: app.log,
  });

  app.register(productsRoutes, {
    prefix: "/api/products",
    db,
    knowledgeClients,
    demoLink,
    demoAuthCipher,
  });
  const mailConfig = mailConfigOverride ?? readMailConfig();


  if (!mailClientOverride && !mailConfig.enabled) {
    app.log.warn('Booking emails are disabled: MAILTRAP_API_TOKEN is not configured');
  } else if (!mailClientOverride && mailConfig.mode === 'sandbox') {
    app.log.warn('Booking emails are sent to the Mailtrap sandbox and will not reach customers');
  }
  const mailClient =
    mailClientOverride ??
    (mailConfig.enabled
      ? createMailtrapClient({
          apiToken: mailConfig.apiToken,
          mode: mailConfig.mode,
          inboxId: mailConfig.inboxId,
          fromEmail: mailConfig.fromEmail,
          fromName: mailConfig.fromName,
        })
      : null);
  const bookingMailer = mailClient
    ? createBookingMailer({
        mailClient,
        demoLink,
        publicAppUrl: mailConfig.publicAppUrl,
        reminderLeadMinutes: mailConfig.reminderLeadMinutes,
        logger: app.log,
      })
    : null;

  app.register(bookingsRoutes, { prefix: "/api/bookings", db });
  app.register(demoRoutes, {
    prefix: "/api/demo",
    db,
    demoLink,
    knowledgeClients,
    live,
    analytics,
    bookingMailer,
    rateLimit: rateLimitConfig,
  });

  if (bookingMailer && enableBookingScheduler) {
    const bookingScheduler = createBookingScheduler({
      bookingsRepo: createBookingsRepo(db),
      mailer: bookingMailer,
      leadMinutes: mailConfig.reminderLeadMinutes,
      logger: app.log,
    });
    app.addHook("onReady", async () => {
      bookingScheduler.start();
    });
    app.addHook("onClose", async () => bookingScheduler.stop());
  }
  const liveEvents = createLiveEvents({ db, logger: app.log });
  app.addHook("onReady", async () => {
    liveEvents.start();
  });
  // preClose: release the LISTEN connection and close sockets before the server and the
  // database pool shut down (pool.end() waits forever for a client still checked out).
  app.addHook("preClose", async () => liveEvents.close());

  app.register(liveSessionsRoutes, {
    prefix: "/api/live-sessions",
    live,
    liveEvents,
    corsOrigins,
    findUser: (id) => authRepo.findUserById(id),
    rateLimit: rateLimitConfig,
  });
  app.register(livekitWebhookRoutes, {
    prefix: "/api/livekit",
    live,
    getLiveKit,
  });
  return app;
}

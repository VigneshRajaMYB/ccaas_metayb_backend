import './env.js';
import { z } from 'zod';

const serverEnv = z.object({
  HOST: z.string().min(1).default('127.0.0.1'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  JWT_SECRET: z.string().min(32),
  DEMO_LINK_SECRET: z.string().min(32).optional(),
  CORS_ORIGIN: z.string().default('http://localhost:5173,http://127.0.0.1:5173'),
  TRUST_PROXY: z.enum(['true', 'false']).default('false'),
  RATE_LIMIT_WINDOW: z.string().min(1).default('15 minutes'),
  RATE_LIMIT_MAX: z.coerce.number().int().positive().default(100),
  LOGIN_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(5),
  WIDGET_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(20),
  LIVE_SESSION_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(10),
  MAX_LIVE_DEMOS: z.coerce.number().int().positive().default(3),
  // Longest a live demo may run; the agent says goodbye and closes the call at this point.
  AGENT_MAX_CALL_MINUTES: z.coerce.number().int().min(5).max(120).default(12),
});

export function readServerConfig() {
  const config = serverEnv.parse(process.env);
  const corsOrigins = config.CORS_ORIGIN.split(',').map((origin) => origin.trim()).filter(Boolean);
  return {
    host: config.HOST,
    port: config.PORT,
    jwtSecret: config.JWT_SECRET,
    demoLinkSecret: config.DEMO_LINK_SECRET ?? config.JWT_SECRET,
    corsOrigins,
    trustProxy: config.TRUST_PROXY === 'true',
    maxLiveDemos: config.MAX_LIVE_DEMOS,
    maxCallMinutes: config.AGENT_MAX_CALL_MINUTES,
    rateLimit: {
      timeWindow: config.RATE_LIMIT_WINDOW,
      max: config.RATE_LIMIT_MAX,
      loginMax: config.LOGIN_RATE_LIMIT_MAX,
      widgetMax: config.WIDGET_RATE_LIMIT_MAX,
      liveSessionMax: config.LIVE_SESSION_RATE_LIMIT_MAX,
    },
  };
}

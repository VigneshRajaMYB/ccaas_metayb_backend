import './env.js';
import { z } from 'zod';

const serverEnv = z.object({
  HOST: z.string().min(1).default('127.0.0.1'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  JWT_SECRET: z.string().min(32),
  CORS_ORIGIN: z.string().default('http://localhost:5173,http://127.0.0.1:5173'),
  TRUST_PROXY: z.enum(['true', 'false']).default('false'),
  RATE_LIMIT_WINDOW: z.string().min(1).default('15 minutes'),
  RATE_LIMIT_MAX: z.coerce.number().int().positive().default(100),
  LOGIN_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(5),
});

export function readServerConfig() {
  const config = serverEnv.parse(process.env);
  const corsOrigins = config.CORS_ORIGIN.split(',').map((origin) => origin.trim()).filter(Boolean);
  return {
    host: config.HOST,
    port: config.PORT,
    jwtSecret: config.JWT_SECRET,
    corsOrigins,
    trustProxy: config.TRUST_PROXY === 'true',
    rateLimit: {
      timeWindow: config.RATE_LIMIT_WINDOW,
      max: config.RATE_LIMIT_MAX,
      loginMax: config.LOGIN_RATE_LIMIT_MAX,
    },
  };
}

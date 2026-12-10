import './env.js';
import { z } from 'zod';

const serverEnv = z.object({
  HOST: z.string().min(1).default('127.0.0.1'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  JWT_SECRET: z.string().min(32),
});

export function readServerConfig() {
  const config = serverEnv.parse(process.env);
  return { host: config.HOST, port: config.PORT, jwtSecret: config.JWT_SECRET };
}

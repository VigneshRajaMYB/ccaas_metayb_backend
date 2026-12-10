import { z } from 'zod';

export const tokenRequestSchema = z.strictObject({
  roomName: z.string().min(1).max(128),
});

export const tokenResponseSchema = z.object({
  token: z.string(),
  url: z.string(),
  roomName: z.string(),
});

export const errorSchema = z.object({
  statusCode: z.number().int(),
  code: z.string().optional(),
  error: z.string(),
  message: z.string(),
});

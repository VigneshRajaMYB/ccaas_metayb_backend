import { z } from 'zod';

export const credentialsSchema = z.strictObject({
  email: z.email().max(254),
  password: z.string().min(12).max(128).meta({ format: 'password', writeOnly: true }),
});

export const registerSchema = credentialsSchema.extend({
  roleId: z.int().positive(),
  departmentId: z.int().positive(),
});

export const userSchema = z.object({
  id: z.uuid(),
  email: z.email(),
  createdAt: z.iso.datetime(),
});

export const loginResponseSchema = z.object({
  accessToken: z.string(),
  refreshToken: z.string(),
  user: userSchema,
});

export const refreshRequestSchema = z.strictObject({
  refreshToken: z.string().min(1),
});

export const refreshResponseSchema = z.object({
  accessToken: z.string(),
  refreshToken: z.string(),
});

export const logoutSchema = z.strictObject({
  refreshToken: z.string().min(1).optional(),
}).nullable();

export const errorSchema = z.object({
  statusCode: z.number().int(),
  code: z.string().optional(),
  error: z.string(),
  message: z.string(),
});

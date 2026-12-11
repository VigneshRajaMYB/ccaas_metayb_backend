import { z } from 'zod';

export const credentialsSchema = z.strictObject({
  email: z.email().max(254),
  password: z.string().min(12).max(128).meta({ format: 'password', writeOnly: true }),
});

// Login only checks that a password was supplied; strength rules apply at registration.
export const loginSchema = z.strictObject({
  email: z.email().max(254),
  password: z.string().min(1).max(128).meta({ format: 'password', writeOnly: true }),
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

export const authUserSchema = userSchema.extend({
  role: z.string().nullable(),
  roleId: z.int().nullable(),
  department: z.string().nullable(),
  departmentId: z.int().nullable(),
  agentStatus: z.enum(['ready', 'busy', 'offline']),
});

export const agentStatusSchema = z.strictObject({
  status: z.enum(['ready', 'busy', 'offline']),
});

export const loginResponseSchema = z.object({
  accessToken: z.string(),
  refreshToken: z.string(),
  user: authUserSchema,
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

import { z } from 'zod';

export const agentStatusEnum = z.enum(['ready', 'busy', 'offline']);

export const agentSchema = z.object({
  id: z.uuid(),
  email: z.email(),
  role: z.string().nullable(),
  roleId: z.int().nullable(),
  department: z.string().nullable(),
  departmentId: z.int().nullable(),
  agentStatus: agentStatusEnum,
  agentLastSeenAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
});

export const agentOptionSchema = z.object({
  id: z.int().positive(),
  name: z.string(),
  description: z.string().nullable(),
});

export const agentOptionsResponseSchema = z.object({
  roles: z.array(agentOptionSchema),
  departments: z.array(agentOptionSchema),
});

export const listAgentsQuerySchema = z.strictObject({
  search: z.string().trim().max(200).optional(),
  departmentId: z.coerce.number().int().positive().optional(),
  status: agentStatusEnum.optional(),
});

export const agentParamsSchema = z.strictObject({
  id: z.uuid(),
});

export const createAgentSchema = z.strictObject({
  email: z.email().max(254),
  password: z.string().min(8).max(128).meta({ format: 'password', writeOnly: true }),
  roleId: z.int().positive().optional(),
  departmentId: z.int().positive(),
  agentStatus: agentStatusEnum.default('offline'),
});

export const updateAgentSchema = z.strictObject({
  email: z.email().max(254).optional(),
  password: z.string().min(8).max(128).meta({ format: 'password', writeOnly: true }).optional(),
  roleId: z.int().positive().optional(),
  departmentId: z.int().positive().optional(),
  agentStatus: agentStatusEnum.optional(),
}).refine((data) => Object.keys(data).length > 0, {
  message: 'At least one field must be updated',
});

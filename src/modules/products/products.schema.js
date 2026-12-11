import { z } from 'zod';

export const demoAuthInputSchema = z.strictObject({
  requiresAuth: z.boolean().default(false),
  loginUrl: z.url({ protocol: /^https?$/ }).optional().nullable(),
  email: z.string().trim().min(1).max(254).optional().nullable(),
  password: z.string().min(1).max(256).meta({ format: 'password', writeOnly: true }).optional().nullable(),
});

export const demoAuthOutputSchema = z.object({
  requiresAuth: z.boolean(),
  loginUrl: z.string().nullable(),
  email: z.string().nullable(),
  hasPassword: z.boolean(),
});

export const createProductSchema = z.strictObject({
  name: z.string().trim().min(1).max(200),
  description: z.string().trim().max(2000).optional(),
  websiteUrl: z.url({ protocol: /^https?$/ }),
  maxPages: z.int().min(1).max(500).default(50),
  maxDepth: z.int().min(0).max(5).default(2),
  demoAuth: demoAuthInputSchema.optional(),
});

export const updateProductSchema = z.strictObject({
  name: z.string().trim().min(1).max(200).optional(),
  description: z.string().trim().max(2000).nullable().optional(),
  websiteUrl: z.url({ protocol: /^https?$/ }).optional(),
  demoAuth: demoAuthInputSchema.optional(),
}).refine((data) => Object.keys(data).length > 0, {
  message: 'At least one field must be updated',
});

export const productParamsSchema = z.strictObject({
  id: z.uuid(),
});

export const productCrawlSchema = z.object({
  sourceId: z.uuid(),
  status: z.string(),
  pagesCrawled: z.int(),
  chunksCount: z.int(),
  errorMessage: z.string().nullable(),
  updatedAt: z.iso.datetime(),
});

export const productSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  description: z.string().nullable(),
  websiteUrl: z.string(),
  demoAuth: demoAuthOutputSchema,
  createdBy: z.uuid().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  crawl: productCrawlSchema.nullable(),
  // Encrypted product id for the public /videobot?id= demo link.
  demoToken: z.string(),
});

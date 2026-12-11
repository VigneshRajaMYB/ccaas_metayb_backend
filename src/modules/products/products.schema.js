import { z } from 'zod';

export const createProductSchema = z.strictObject({
  name: z.string().trim().min(1).max(200),
  description: z.string().trim().max(2000).optional(),
  websiteUrl: z.url({ protocol: /^https?$/ }),
  maxPages: z.int().min(1).max(500).default(50),
  maxDepth: z.int().min(0).max(5).default(2),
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
  createdBy: z.uuid().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  crawl: productCrawlSchema.nullable(),
  // Encrypted product id for the public /videobot?id= demo link.
  demoToken: z.string(),
});

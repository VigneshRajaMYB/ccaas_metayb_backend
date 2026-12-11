import { z } from 'zod';

export const crawlRequestSchema = z.strictObject({
  url: z.url(),
  departmentId: z.int().positive().optional(),
  maxPages: z.int().min(1).max(500).default(50),
  maxDepth: z.int().min(0).max(5).default(2),
  allowPatterns: z.array(z.string().min(1)).max(20).optional(),
});

export const knowledgeSourceSchema = z.object({
  id: z.uuid(),
  departmentId: z.int().positive().nullable(),
  createdBy: z.uuid().nullable(),
  rootUrl: z.string(),
  status: z.string(),
  maxPages: z.int(),
  maxDepth: z.int(),
  pagesCrawled: z.int(),
  chunksCount: z.int(),
  errorMessage: z.string().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

export const sourcePagesResponseSchema = z.object({
  source: knowledgeSourceSchema,
  pages: z.array(z.object({
    url: z.string(),
    title: z.string().nullable(),
    content: z.string(),
  })),
});

export const listSourcesQuerySchema = z.strictObject({
  departmentId: z.coerce.number().int().positive().optional(),
});

export const sourceParamsSchema = z.strictObject({
  id: z.uuid(),
});

export const searchRequestSchema = z.strictObject({
  query: z.string().min(1).max(2000),
  departmentId: z.int().positive().optional(),
  sourceId: z.uuid().optional(),
  topK: z.int().min(1).max(20).default(5),
});

export const chunkMatchSchema = z.object({
  id: z.uuid(),
  sourceId: z.uuid(),
  departmentId: z.int().positive().nullable(),
  pageUrl: z.string(),
  pageTitle: z.string().nullable(),
  chunkIndex: z.int(),
  content: z.string(),
  tokenEstimate: z.int(),
  similarity: z.number(),
});

export const searchResponseSchema = z.object({
  matches: z.array(chunkMatchSchema),
});

export const askRequestSchema = z.strictObject({
  question: z.string().min(1).max(2000),
  departmentId: z.int().positive().optional(),
  sourceId: z.uuid().optional(),
  topK: z.int().min(1).max(20).default(5),
});

export const askResponseSchema = z.object({
  answer: z.string(),
  model: z.string(),
  citations: z.array(z.string()),
  matches: z.array(chunkMatchSchema),
});

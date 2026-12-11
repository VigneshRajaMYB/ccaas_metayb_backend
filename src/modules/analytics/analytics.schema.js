import { z } from 'zod';
import { QUESTION_CATEGORIES, QUESTION_CHANNELS } from './analytics.classify.js';

const booleanQuery = z.enum(['true', 'false']).transform((value) => value === 'true');

const reportFilters = {
  channel: z.enum(QUESTION_CHANNELS).optional(),
  departmentId: z.coerce.number().int().positive().optional(),
  productId: z.uuid().optional(),
  liveSessionId: z.uuid().optional(),
  from: z.iso.datetime().optional(),
  to: z.iso.datetime().optional(),
};

export const questionAnalyticsSchema = z.object({
  id: z.uuid(),
  channel: z.string(),
  liveSessionId: z.uuid().nullable(),
  productId: z.uuid().nullable(),
  departmentId: z.int().positive().nullable(),
  question: z.string(),
  category: z.string(),
  wasAnswered: z.boolean(),
  needsReview: z.boolean(),
  knowledgeSearched: z.boolean(),
  topSimilarity: z.number().nullable(),
  matchCount: z.int(),
  answerSnippet: z.string().nullable(),
  askedBy: z.string().nullable(),
  createdAt: z.iso.datetime(),
});

export const listQuestionsQuerySchema = z.strictObject({
  ...reportFilters,
  category: z.enum(QUESTION_CATEGORIES).optional(),
  needsReview: booleanQuery.optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export const listQuestionsResponseSchema = z.object({
  questions: z.array(questionAnalyticsSchema),
});

export const summaryQuerySchema = z.strictObject(reportFilters);

export const summaryResponseSchema = z.object({
  total: z.int(),
  answered: z.int(),
  needsReview: z.int(),
  answerRate: z.number().nullable(),
  byCategory: z.array(z.object({
    category: z.string(),
    count: z.int(),
    unanswered: z.int(),
  })),
  byChannel: z.array(z.object({
    channel: z.string(),
    count: z.int(),
    unanswered: z.int(),
  })),
  recentNeedsReview: z.array(questionAnalyticsSchema),
});

export const listCallsQuerySchema = z.strictObject({
  departmentId: reportFilters.departmentId,
  productId: reportFilters.productId,
  from: reportFilters.from,
  to: reportFilters.to,
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export const callAnalyticsSchema = z.object({
  liveSessionId: z.uuid(),
  productId: z.uuid().nullable(),
  productName: z.string().nullable(),
  visitorName: z.string().nullable(),
  visitorEmail: z.string().nullable(),
  status: z.string().nullable(),
  startedAt: z.iso.datetime().nullable(),
  endedAt: z.iso.datetime().nullable(),
  questionCount: z.int(),
  answered: z.int(),
  needsReview: z.int(),
  firstAskedAt: z.iso.datetime(),
  lastAskedAt: z.iso.datetime(),
});

export const listCallsResponseSchema = z.object({
  total: z.int(),
  calls: z.array(callAnalyticsSchema),
});

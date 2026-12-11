import { randomUUID } from 'node:crypto';
import { and, desc, eq, gte, lte, sql } from 'drizzle-orm';
import { createOrm, questionAnalytics, liveSessions, products } from '../../db/index.js';

function buildFilters({
  channel, departmentId, productId, category, needsReview, liveSessionId, from, to,
} = {}) {
  const conditions = [sql`true`];
  if (channel !== undefined) conditions.push(eq(questionAnalytics.channel, channel));
  if (departmentId !== undefined) conditions.push(eq(questionAnalytics.department_id, departmentId));
  if (productId !== undefined) conditions.push(eq(questionAnalytics.product_id, productId));
  if (category !== undefined) conditions.push(eq(questionAnalytics.category, category));
  if (needsReview !== undefined) conditions.push(eq(questionAnalytics.needs_review, needsReview));
  if (liveSessionId !== undefined) conditions.push(eq(questionAnalytics.live_session_id, liveSessionId));
  if (from !== undefined) conditions.push(gte(questionAnalytics.created_at, new Date(from)));
  if (to !== undefined) conditions.push(lte(questionAnalytics.created_at, new Date(to)));
  return and(...conditions);
}

/**
 * Create a Drizzle repository for the question analytics log.
 */
export function createAnalyticsRepo(db) {
  const orm = createOrm(db);

  return {
    async logQuestion({
      channel,
      liveSessionId,
      productId,
      departmentId,
      question,
      category,
      wasAnswered,
      needsReview,
      knowledgeSearched,
      topSimilarity,
      matchCount,
      answerSnippet,
      askedBy,
    }) {
      const [row] = await orm
        .insert(questionAnalytics)
        .values({
          id: randomUUID(),
          channel,
          live_session_id: liveSessionId ?? null,
          product_id: productId ?? null,
          department_id: departmentId ?? null,
          question: question.slice(0, 2000),
          category,
          was_answered: wasAnswered,
          needs_review: needsReview,
          knowledge_searched: knowledgeSearched,
          top_similarity: topSimilarity === null || topSimilarity === undefined
            ? null
            : topSimilarity.toFixed(4),
          match_count: matchCount ?? 0,
          answer_snippet: answerSnippet ? answerSnippet.slice(0, 1000) : null,
          asked_by: askedBy ? String(askedBy).slice(0, 120) : null,
        })
        .returning();
      return row;
    },

    async listQuestions({ limit = 50, offset = 0, ...filters } = {}) {
      return orm
        .select()
        .from(questionAnalytics)
        .where(buildFilters(filters))
        .orderBy(desc(questionAnalytics.created_at))
        .limit(limit)
        .offset(offset);
    },

    async summarize(filters = {}) {
      const where = buildFilters(filters);

      const [totals] = await orm
        .select({
          total: sql`count(*)`.mapWith(Number),
          answered: sql`count(*) filter (where ${questionAnalytics.was_answered})`.mapWith(Number),
          needsReview: sql`count(*) filter (where ${questionAnalytics.needs_review})`.mapWith(Number),
        })
        .from(questionAnalytics)
        .where(where);

      const byCategory = await orm
        .select({
          category: questionAnalytics.category,
          count: sql`count(*)`.mapWith(Number),
          unanswered: sql`count(*) filter (where not ${questionAnalytics.was_answered})`.mapWith(Number),
        })
        .from(questionAnalytics)
        .where(where)
        .groupBy(questionAnalytics.category)
        .orderBy(desc(sql`count(*)`));

      const byChannel = await orm
        .select({
          channel: questionAnalytics.channel,
          count: sql`count(*)`.mapWith(Number),
          unanswered: sql`count(*) filter (where not ${questionAnalytics.was_answered})`.mapWith(Number),
        })
        .from(questionAnalytics)
        .where(where)
        .groupBy(questionAnalytics.channel)
        .orderBy(desc(sql`count(*)`));

      return { totals, byCategory, byChannel };
    },

    /** One row per live call, with its question counts, for a per-call drill-down. */
    async summarizeBySession({ limit = 50, offset = 0, ...filters } = {}) {
      const where = and(
        sql`${questionAnalytics.live_session_id} is not null`,
        buildFilters(filters),
      );

      return orm
        .select({
          liveSessionId: questionAnalytics.live_session_id,
          productId: questionAnalytics.product_id,
          productName: products.name,
          visitorName: liveSessions.visitor_name,
          visitorEmail: liveSessions.visitor_email,
          status: liveSessions.status,
          startedAt: liveSessions.started_at,
          endedAt: liveSessions.ended_at,
          count: sql`count(*)`.mapWith(Number),
          answered: sql`count(*) filter (where ${questionAnalytics.was_answered})`.mapWith(Number),
          needsReview: sql`count(*) filter (where ${questionAnalytics.needs_review})`.mapWith(Number),
          firstAskedAt: sql`min(${questionAnalytics.created_at})`.mapWith((value) => new Date(value)),
          lastAskedAt: sql`max(${questionAnalytics.created_at})`.mapWith((value) => new Date(value)),
        })
        .from(questionAnalytics)
        .leftJoin(liveSessions, eq(questionAnalytics.live_session_id, liveSessions.id))
        .leftJoin(products, eq(questionAnalytics.product_id, products.id))
        .where(where)
        .groupBy(
          questionAnalytics.live_session_id,
          questionAnalytics.product_id,
          products.name,
          liveSessions.visitor_name,
          liveSessions.visitor_email,
          liveSessions.status,
          liveSessions.started_at,
          liveSessions.ended_at,
        )
        .orderBy(desc(sql`max(${questionAnalytics.created_at})`))
        .limit(limit)
        .offset(offset);
    },

    /** Count of distinct live calls, for paging summarizeBySession. */
    async countSessions(filters = {}) {
      const where = and(
        sql`${questionAnalytics.live_session_id} is not null`,
        buildFilters(filters),
      );

      const [row] = await orm
        .select({ total: sql`count(distinct ${questionAnalytics.live_session_id})`.mapWith(Number) })
        .from(questionAnalytics)
        .where(where);

      return row?.total ?? 0;
    },
  };
}

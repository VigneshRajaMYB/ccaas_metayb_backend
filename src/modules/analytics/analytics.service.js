import { classifyQuestion, evaluateAnswerQuality } from './analytics.classify.js';

function formatQuestion(row) {
  return {
    id: row.id,
    channel: row.channel,
    liveSessionId: row.live_session_id ?? null,
    productId: row.product_id ?? null,
    departmentId: row.department_id ?? null,
    question: row.question,
    category: row.category,
    wasAnswered: row.was_answered,
    needsReview: row.needs_review,
    knowledgeSearched: row.knowledge_searched,
    topSimilarity: row.top_similarity === null ? null : Number(row.top_similarity),
    matchCount: row.match_count,
    answerSnippet: row.answer_snippet ?? null,
    askedBy: row.asked_by ?? null,
    createdAt: row.created_at.toISOString(),
  };
}

/**
 * Create the question analytics service: records every question asked to the
 * agent and builds insight reports for departments.
 */
export function createAnalyticsService({ repo }) {
  return {
    /**
     * Log one question. `matches` are the knowledge-base results the agent had,
     * `searched` whether it looked anything up, and `answerSnippet` what it
     * replied; together they decide whether it counts as answered. Pass
     * `category: 'escalation'` for a handover to a human.
     */
    async recordQuestion({
      channel = 'api',
      question,
      matches = [],
      searched = true,
      answerSnippet,
      category,
      liveSessionId,
      productId,
      departmentId,
      askedBy,
    }) {
      const quality = evaluateAnswerQuality(matches, answerSnippet, { searched });
      return repo.logQuestion({
        channel,
        question,
        category: category ?? classifyQuestion(question),
        ...quality,
        // A handover to a human means the agent could not resolve it on its own.
        ...(category === 'escalation' ? { wasAnswered: false, needsReview: true } : {}),
        knowledgeSearched: searched,
        liveSessionId,
        productId,
        departmentId,
        askedBy,
        answerSnippet,
      });
    },

    async listQuestions(filters) {
      const rows = await repo.listQuestions(filters);
      return rows.map(formatQuestion);
    },

    /** One page of live calls, with their question counts, for a per-call drill-down. */
    async listCalls(filters) {
      const [rows, total] = await Promise.all([
        repo.summarizeBySession(filters),
        repo.countSessions(filters),
      ]);

      return {
        total,
        calls: rows.map((row) => ({
          liveSessionId: row.liveSessionId,
          productId: row.productId,
          productName: row.productName ?? null,
          visitorName: row.visitorName ?? null,
          visitorEmail: row.visitorEmail ?? null,
          status: row.status ?? null,
          startedAt: row.startedAt ? row.startedAt.toISOString() : null,
          endedAt: row.endedAt ? row.endedAt.toISOString() : null,
          questionCount: row.count,
          answered: row.answered,
          needsReview: row.needsReview,
          firstAskedAt: row.firstAskedAt.toISOString(),
          lastAskedAt: row.lastAskedAt.toISOString(),
        })),
      };
    },

    async getSummary(filters = {}) {
      const { totals, byCategory, byChannel } = await repo.summarize(filters);
      const recent = await repo.listQuestions({ ...filters, needsReview: true, limit: 10 });
      const total = totals?.total ?? 0;
      const answered = totals?.answered ?? 0;

      return {
        total,
        answered,
        needsReview: totals?.needsReview ?? 0,
        answerRate: total ? Number((answered / total).toFixed(4)) : null,
        byCategory,
        byChannel,
        recentNeedsReview: recent.map(formatQuestion),
      };
    },
  };
}

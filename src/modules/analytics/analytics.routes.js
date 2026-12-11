import { errorSchema } from '../auth/auth.schema.js';
import {
  listQuestionsQuerySchema,
  listQuestionsResponseSchema,
  summaryQuerySchema,
  summaryResponseSchema,
  listCallsQuerySchema,
  listCallsResponseSchema,
} from './analytics.schema.js';

export async function analyticsRoutes(app, { analytics }) {
  app.get('/questions', {
    preHandler: app.authenticate,
    schema: {
      tags: ['Analytics'],
      summary: 'List questions visitors asked the agent (filter by department, product, category, needs review, date)',
      security: [{ bearerAuth: [] }],
      querystring: listQuestionsQuerySchema,
      response: {
        200: listQuestionsResponseSchema,
        400: errorSchema,
        401: errorSchema,
      },
    },
  }, async (request) => ({ questions: await analytics.listQuestions(request.query) }));

  app.get('/summary', {
    preHandler: app.authenticate,
    schema: {
      tags: ['Analytics'],
      summary: 'Insight report: questions by category, answer rate and questions the agent could not answer',
      security: [{ bearerAuth: [] }],
      querystring: summaryQuerySchema,
      response: {
        200: summaryResponseSchema,
        400: errorSchema,
        401: errorSchema,
      },
    },
  }, async (request) => analytics.getSummary(request.query));

  app.get('/calls', {
    preHandler: app.authenticate,
    schema: {
      tags: ['Analytics'],
      summary: 'Drill-down: every live call with its question counts (filter by department, product, date)',
      security: [{ bearerAuth: [] }],
      querystring: listCallsQuerySchema,
      response: {
        200: listCallsResponseSchema,
        400: errorSchema,
        401: errorSchema,
      },
    },
  }, async (request) => ({ calls: await analytics.listCalls(request.query) }));
}

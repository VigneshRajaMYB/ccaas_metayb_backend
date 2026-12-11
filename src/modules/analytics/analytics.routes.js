import { errorSchema } from '../auth/auth.schema.js';
import {
  listQuestionsQuerySchema,
  listQuestionsResponseSchema,
  summaryQuerySchema,
  summaryResponseSchema,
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
}

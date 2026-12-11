import { z } from 'zod';
import { readKnowledgeConfig } from '../../config/ai.js';
import { errorSchema } from '../auth/auth.schema.js';
import { createEmbeddingsClient } from './embeddings.client.js';
import { createGeekflareClient } from './geekflare.client.js';
import { createGroqClient } from './groq.client.js';
import { createKnowledgeRepo } from './knowledge.repo.js';
import {
  askRequestSchema,
  askResponseSchema,
  crawlRequestSchema,
  knowledgeSourceSchema,
  listSourcesQuerySchema,
  searchRequestSchema,
  searchResponseSchema,
  sourcePagesResponseSchema,
  sourceParamsSchema,
} from './knowledge.schema.js';
import { createKnowledgeService } from './knowledge.service.js';

export function createLazyClients(overrides = {}) {
  let cached = null;
  return () => {
    if (cached) return cached;
    const config =
      overrides.geekflare && overrides.embeddings && overrides.groq
        ? null
        : readKnowledgeConfig();

    cached = {
      geekflare:
        overrides.geekflare ??
        createGeekflareClient({
          apiKey: config.geekflareApiKey,
          baseUrl: config.geekflareBaseUrl,
        }),
      embeddings:
        overrides.embeddings ??
        createEmbeddingsClient({
          model: config.embeddingModel,
        }),
      groq:
        overrides.groq ??
        createGroqClient({
          apiKey: config.groqApiKey,
          model: config.groqModel,
        }),
    };
    return cached;
  };
}

export async function knowledgeRoutes(app, { db, knowledgeClients, analytics }) {
  const service = createKnowledgeService({
    repo: createKnowledgeRepo(db),
    getClients: createLazyClients(knowledgeClients),
  });

  app.post('/crawl', {
    preHandler: app.authenticate,
    schema: {
      tags: ['Knowledge'],
      summary: 'Crawl a website via Geekflare and store embedded chunks',
      security: [{ bearerAuth: [] }],
      body: crawlRequestSchema,
      response: {
        201: knowledgeSourceSchema,
        400: errorSchema,
        401: errorSchema,
        404: errorSchema,
        502: errorSchema,
      },
    },
  }, async (request, reply) => {
    const source = await service.crawlAndEmbed({
      ...request.body,
      createdBy: request.user.sub,
    });
    return reply.code(201).send(source);
  });

  app.get('/sources', {
    preHandler: app.authenticate,
    schema: {
      tags: ['Knowledge'],
      summary: 'List crawled knowledge sources',
      security: [{ bearerAuth: [] }],
      querystring: listSourcesQuerySchema,
      response: {
        200: z.object({ sources: z.array(knowledgeSourceSchema) }),
        401: errorSchema,
      },
    },
  }, async (request) => {
    const sources = await service.listSources(request.query);
    return { sources };
  });

  app.get('/sources/:id', {
    preHandler: app.authenticate,
    schema: {
      tags: ['Knowledge'],
      summary: 'Get details for a crawled knowledge source',
      security: [{ bearerAuth: [] }],
      params: sourceParamsSchema,
      response: {
        200: knowledgeSourceSchema,
        401: errorSchema,
        404: errorSchema,
      },
    },
  }, async (request) => service.getSource(request.params.id));

  app.get('/sources/:id/pages', {
    preHandler: app.authenticate,
    schema: {
      tags: ['Knowledge'],
      summary: 'Preview the crawled pages and stored text of a knowledge source',
      security: [{ bearerAuth: [] }],
      params: sourceParamsSchema,
      response: {
        200: sourcePagesResponseSchema,
        401: errorSchema,
        404: errorSchema,
      },
    },
  }, async (request) => service.getSourcePages(request.params.id));

  app.delete('/sources/:id', {
    preHandler: app.authenticate,
    schema: {
      tags: ['Knowledge'],
      summary: 'Delete a knowledge source and all its embedded chunks',
      security: [{ bearerAuth: [] }],
      params: sourceParamsSchema,
      response: {
        401: errorSchema,
        404: errorSchema,
      },
    },
  }, async (request, reply) => {
    await service.deleteSource(request.params.id);
    return reply.code(204).send();
  });

  app.post('/search', {
    preHandler: app.authenticate,
    schema: {
      tags: ['Knowledge'],
      summary: 'Semantic vector search across embedded website chunks',
      security: [{ bearerAuth: [] }],
      body: searchRequestSchema,
      response: {
        200: searchResponseSchema,
        400: errorSchema,
        401: errorSchema,
      },
    },
  }, async (request) => {
    const matches = await service.search(request.body);
    return { matches };
  });

  app.post('/ask', {
    preHandler: app.authenticate,
    schema: {
      tags: ['Knowledge'],
      summary: 'Answer a customer question using RAG over crawled website chunks (Groq)',
      security: [{ bearerAuth: [] }],
      body: askRequestSchema,
      response: {
        200: askResponseSchema,
        400: errorSchema,
        401: errorSchema,
        502: errorSchema,
      },
    },
  }, async (request) => {
    const result = await service.ask(request.body);
    await analytics
      ?.recordQuestion({
        question: request.body.question,
        matches: result.matches,
        departmentId: request.body.departmentId,
        askedBy: request.user.sub,
        answerSnippet: result.answer,
      })
      .catch((error) => request.log.warn({ err: error }, 'Could not record question analytics'));
    return result;
  });
}

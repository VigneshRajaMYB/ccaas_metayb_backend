import { z } from 'zod';
import { errorSchema } from '../auth/auth.schema.js';
import { createKnowledgeRepo } from '../knowledge/knowledge.repo.js';
import { createLazyClients } from '../knowledge/knowledge.routes.js';
import { createKnowledgeService } from '../knowledge/knowledge.service.js';
import { createBookingsRepo } from '../bookings/bookings.repo.js';
import { createBookingSchema } from '../bookings/bookings.schema.js';
import { createProductsRepo } from '../products/products.repo.js';

const demoParamsSchema = z.strictObject({
  token: z.string().min(1).max(512),
});

const publicDemoSchema = z.object({
  name: z.string(),
  description: z.string().nullable(),
  websiteUrl: z.string(),
  ready: z.boolean(),
});

const askBodySchema = z.strictObject({
  question: z.string().trim().min(1).max(1000),
});

const askResponseSchema = z.object({
  answer: z.string(),
  citations: z.array(z.object({ url: z.string(), title: z.string().nullable() })),
});

const MAX_CITATIONS = 3;

// Tuned for the small website chat panel: short, friendly, no inline links.
export const WIDGET_SYSTEM_PROMPT = [
  'You are MetaMate, a friendly assistant on a company website, helping visitors learn about the product.',
  'Answer using ONLY the provided knowledge base context.',
  'Keep answers short: 2 to 4 sentences, or a short bullet list when listing items. Use plain Markdown.',
  'Do not include URLs or "Source:" lines; sources are shown separately.',
  'Never mention "the context" or "the knowledge base"; speak naturally as the company assistant.',
  'If the context does not contain the answer, say you are not sure and suggest booking a demo with the team.',
].join(' ');

function invalidLinkError() {
  return Object.assign(new Error('This demo link is invalid or has expired'), { statusCode: 404 });
}

/**
 * Public routes used by the /videobot page and the embeddable website chatbot.
 * The token is an encrypted product id; only public product fields are returned,
 * and answers only come from that product's own crawled website.
 */
export async function demoRoutes(app, { db, demoLink, knowledgeClients, live, analytics, bookingMailer, rateLimit }) {
  const products = createProductsRepo(db);
  const bookings = createBookingsRepo(db);
  const knowledge = createKnowledgeService({
    repo: createKnowledgeRepo(db),
    getClients: createLazyClients(knowledgeClients),
  });

  async function resolveProduct(token) {
    const productId = demoLink.decryptId(token);
    const product = productId ? await products.getProductById(productId) : null;
    if (!product) throw invalidLinkError();
    return product;
  }

  app.get('/:token', {
    schema: {
      tags: ['Demo'],
      summary: 'Resolve an encrypted demo link to its public product details',
      params: demoParamsSchema,
      response: { 200: publicDemoSchema, 404: errorSchema },
    },
  }, async (request) => {
    const product = await resolveProduct(request.params.token);
    return {
      name: product.name,
      description: product.description ?? null,
      websiteUrl: product.website_url,
      ready: product.source_status === 'completed',
    };
  });

  app.post('/:token/bookings', {
    config: { rateLimit: { max: 5, timeWindow: rateLimit.timeWindow } },
    schema: {
      tags: ['Demo'],
      summary: 'Schedule a demo for later (website visitor)',
      params: demoParamsSchema,
      body: createBookingSchema,
      response: {
        201: z.object({ id: z.uuid(), preferredAt: z.iso.datetime({ offset: true }) }),
        400: errorSchema,
        404: errorSchema,
      },
    },
  }, async (request, reply) => {
    const product = await resolveProduct(request.params.token);
    const id = await bookings.create({ productId: product.id, ...request.body });
    if (bookingMailer) {
      try {
        await bookingMailer.sendBookingConfirmation({
          id,
          productId: product.id,
          productName: product.name,
          ...request.body,
        });
        await bookings.markConfirmationSent(id);
      } catch (error) {
        request.log.error({ err: error, bookingId: id }, 'Failed to send booking confirmation email');
      }
    }
    return reply.code(201).send({ id, preferredAt: request.body.preferredAt });
  });

  app.post('/:token/sessions', {
    config: {
      rateLimit: {
        max: rateLimit.liveSessionMax ?? 10,
        timeWindow: rateLimit.timeWindow,
        errorResponseBuilder: (_request, context) => ({
          statusCode: 429,
          error: 'Too Many Requests',
          message: `Too many video demos were started from your network. Please try again in ${context.after}, or schedule a demo for later.`,
        }),
      },
    },
    schema: {
      tags: ['Demo'],
      summary: 'Start a live AI video demo now (website visitor)',
      params: demoParamsSchema,
      body: z.strictObject({
        visitorName: z.string().trim().min(1).max(120),
        visitorEmail: z.email().max(254).optional(),
        // The visitor's last call from this browser; it is ended when this one starts.
        previousSessionToken: z.string().min(1).max(512).optional(),
      }),
      response: {
        201: z.object({
          livekitUrl: z.string(),
          participantToken: z.string(),
          sessionToken: z.string(),
          productName: z.string(),
          maxCallMinutes: z.number().int(),
          endsAt: z.string(),
        }),
        400: errorSchema,
        404: errorSchema,
        409: errorSchema,
        502: errorSchema,
        503: errorSchema,
      },
    },
  }, async (request, reply) => {
    const product = await resolveProduct(request.params.token);
    const join = await live.startSession({ product, ...request.body });
    return reply.code(201).send(join);
  });

  // /video-meet?token=<sessionToken>: the visitor's own link to their call. Opening it
  // (or refreshing) gets a fresh LiveKit token for the same call.
  app.post('/meet/:sessionToken/join', {
    config: { rateLimit: { max: 30, timeWindow: rateLimit.timeWindow } },
    schema: {
      tags: ['Demo'],
      summary: 'Join (or rejoin) a live demo from its meeting link (website visitor)',
      params: z.strictObject({ sessionToken: z.string().min(1).max(512) }),
      response: {
        200: z.object({
          livekitUrl: z.string(),
          participantToken: z.string(),
          sessionToken: z.string(),
          productName: z.string(),
          visitorName: z.string(),
          status: z.string(),
          maxCallMinutes: z.number().int(),
          endsAt: z.string().nullable(),
          demoToken: z.string(),
        }),
        404: errorSchema,
        410: errorSchema,
      },
    },
  }, async (request) => live.joinAsVisitor(request.params.sessionToken));

  app.post('/sessions/:sessionToken/end', {
    config: { rateLimit: { max: 30, timeWindow: rateLimit.timeWindow } },
    schema: {
      tags: ['Demo'],
      summary: 'End the visitor call for everyone',
      params: z.strictObject({ sessionToken: z.string().min(1).max(512) }),
      response: { 404: errorSchema, 502: errorSchema },
    },
  }, async (request, reply) => {
    await live.endSessionByVisitor(request.params.sessionToken);
    return reply.code(204).send();
  });

  app.post('/sessions/:sessionToken/human', {
    config: { rateLimit: { max: 10, timeWindow: rateLimit.timeWindow } },
    schema: {
      tags: ['Demo'],
      summary: 'Ask for a human specialist to join the live demo (website visitor)',
      params: z.strictObject({ sessionToken: z.string().min(1).max(512) }),
      body: z
        .strictObject({
          reason: z.string().trim().max(300).optional(),
          departmentId: z.int().positive().optional(),
        })
        .nullish(),
      response: { 200: z.object({ status: z.string() }), 404: errorSchema, 409: errorSchema },
    },
  }, async (request) =>
    live.requestHumanByVisitor(request.params.sessionToken, request.body?.reason, request.body?.departmentId));

  app.post('/:token/ask', {
    config: {
      // Every question costs an LLM call: keep a tight per-IP limit for the public widget.
      rateLimit: {
        max: rateLimit.widgetMax,
        timeWindow: rateLimit.timeWindow,
      },
    },
    schema: {
      tags: ['Demo'],
      summary: "Ask the website chatbot a question, answered from the product's crawled website",
      params: demoParamsSchema,
      body: askBodySchema,
      response: { 200: askResponseSchema, 400: errorSchema, 404: errorSchema, 409: errorSchema, 502: errorSchema },
    },
  }, async (request) => {
    const product = await resolveProduct(request.params.token);

    if (!product.source_id || product.source_status !== 'completed') {
      throw Object.assign(new Error('This assistant is still learning about the website. Please try again later.'), {
        statusCode: 409,
      });
    }

    const recordQuestion = (entry) =>
      analytics
        ?.recordQuestion({ channel: 'website_chat', question: request.body.question, productId: product.id, ...entry })
        .catch((error) => request.log.warn({ err: error }, 'Could not record question analytics'));

    try {
      const { answer, matches } = await knowledge.ask({
        question: request.body.question,
        sourceId: product.source_id,
        topK: 5,
        systemPrompt: WIDGET_SYSTEM_PROMPT,
      });
      await recordQuestion({ matches, answerSnippet: answer });

      // Unique pages, best match first, with titles for friendly "Learn more" chips.
      const citations = [];
      const seen = new Set();
      for (const match of matches) {
        if (seen.has(match.pageUrl)) continue;
        seen.add(match.pageUrl);
        citations.push({ url: match.pageUrl, title: match.pageTitle ?? null });
        if (citations.length === MAX_CITATIONS) break;
      }

      return { answer, citations };
    } catch (error) {
      request.log.error({ err: error, productId: product.id }, 'Website chatbot answer failed');
      // The visitor still asked it and got no answer: keep it for review.
      await recordQuestion({});
      // Don't expose upstream (Groq/embedding) error details to public visitors.
      throw Object.assign(new Error('The assistant could not answer right now. Please try again.'), {
        statusCode: 502,
      });
    }
  });
}

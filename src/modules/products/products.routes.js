import { z } from 'zod';
import { errorSchema } from '../auth/auth.schema.js';
import { createKnowledgeRepo } from '../knowledge/knowledge.repo.js';
import { createLazyClients } from '../knowledge/knowledge.routes.js';
import { createKnowledgeService } from '../knowledge/knowledge.service.js';
import { createProductsRepo } from './products.repo.js';
import {
  createProductSchema,
  productParamsSchema,
  productSchema,
  updateProductSchema,
} from './products.schema.js';
import { createProductsService } from './products.service.js';

export async function productsRoutes(app, { db, knowledgeClients, demoLink, demoAuthCipher }) {
  const products = createProductsService({
    repo: createProductsRepo(db),
    knowledge: createKnowledgeService({
      repo: createKnowledgeRepo(db),
      getClients: createLazyClients(knowledgeClients),
    }),
    demoLink,
    demoAuthCipher,
    logger: app.log,
  });

  const secured = {
    preHandler: app.authenticate,
  };

  app.get('/', {
    ...secured,
    schema: {
      tags: ['Products'],
      summary: 'List products with their website crawl status',
      security: [{ bearerAuth: [] }],
      response: { 200: z.object({ products: z.array(productSchema) }), 401: errorSchema },
    },
  }, async () => ({ products: await products.list() }));

  app.get('/:id', {
    ...secured,
    schema: {
      tags: ['Products'],
      summary: 'Get a product',
      security: [{ bearerAuth: [] }],
      params: productParamsSchema,
      response: { 200: productSchema, 401: errorSchema, 404: errorSchema },
    },
  }, async (request) => products.get(request.params.id));

  app.post('/', {
    ...secured,
    schema: {
      tags: ['Products'],
      summary: 'Create a product and crawl its website into the knowledge base',
      security: [{ bearerAuth: [] }],
      body: createProductSchema,
      response: { 201: productSchema, 400: errorSchema, 401: errorSchema, 409: errorSchema },
    },
  }, async (request, reply) => {
    const product = await products.create({ ...request.body, createdBy: request.user.sub });
    return reply.code(201).send(product);
  });

  app.patch('/:id', {
    ...secured,
    schema: {
      tags: ['Products'],
      summary: 'Update a product and its demo authentication credentials',
      security: [{ bearerAuth: [] }],
      params: productParamsSchema,
      body: updateProductSchema,
      response: {
        200: productSchema,
        400: errorSchema,
        401: errorSchema,
        404: errorSchema,
        409: errorSchema,
      },
    },
  }, async (request) => products.update(request.params.id, request.body));

  app.post('/:id/crawl', {
    ...secured,
    schema: {
      tags: ['Products'],
      summary: "Re-crawl a product's website",
      security: [{ bearerAuth: [] }],
      params: productParamsSchema,
      response: { 200: productSchema, 401: errorSchema, 404: errorSchema },
    },
  }, async (request) => products.recrawl(request.params.id, { createdBy: request.user.sub }));

  app.delete('/:id', {
    ...secured,
    schema: {
      tags: ['Products'],
      summary: 'Delete a product (its crawled knowledge source is kept)',
      security: [{ bearerAuth: [] }],
      params: productParamsSchema,
      response: { 401: errorSchema, 404: errorSchema },
    },
  }, async (request, reply) => {
    await products.remove(request.params.id);
    return reply.code(204).send();
  });
}

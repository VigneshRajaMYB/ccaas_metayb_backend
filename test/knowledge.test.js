import assert from 'node:assert/strict';
import test from 'node:test';
import { chunkMarkdown } from '../src/modules/knowledge/chunker.js';
import { createGeekflareClient } from '../src/modules/knowledge/geekflare.client.js';
import { createGroqClient } from '../src/modules/knowledge/groq.client.js';
import { createKnowledgeService } from '../src/modules/knowledge/knowledge.service.js';

test('chunkMarkdown preserves headings and splits oversized sections with overlap', () => {
  const paragraph = 'Sentence about video call screen sharing and automated product demos. '.repeat(25);
  const markdown = `# Overview\n\nShort intro.\n\n## Features\n\n${paragraph}`;

  const chunks = chunkMarkdown({
    content: markdown,
    pageUrl: 'https://example.com/docs',
    pageTitle: 'Overview',
    maxChars: 400,
    overlapChars: 80,
  });

  assert.ok(chunks.length >= 3);
  assert.equal(chunks[0].pageUrl, 'https://example.com/docs');
  assert.equal(chunks[0].chunkIndex, 0);
  assert.match(chunks[1].content, /^## Features/);
  assert.match(chunks[2].content, /^## Features/);
});

test('createGeekflareClient sends x-api-key and normalizes markdown pages', async () => {
  let capturedUrl = '';
  let capturedHeaders = {};
  const client = createGeekflareClient({
    apiKey: 'test-gf-key',
    fetchImpl: async (url, init) => {
      capturedUrl = url;
      capturedHeaders = init.headers;
      return new Response(
        JSON.stringify({
          data: {
            pages: [
              {
                url: 'https://example.com',
                status: 'completed',
                httpStatusCode: 200,
                depth: 0,
                content: '# Home\n\nHello world',
              },
              {
                url: 'https://example.com/404',
                status: 'completed',
                httpStatusCode: 404,
                depth: 1,
                content: 'Not found',
              },
              {
                url: 'https://example.com/failed',
                status: 'failed',
                depth: 1,
                content: 'Error',
              },
            ],
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    },
  });

  const pages = await client.crawlSite({ url: 'https://example.com', maxPages: 10, maxDepth: 1 });
  assert.equal(capturedUrl, 'https://api.geekflare.com/crawl/sync');
  assert.equal(capturedHeaders['x-api-key'], 'test-gf-key');
  assert.equal(pages.length, 1);
  assert.equal(pages[0].title, 'Home');
});

test('createGroqClient returns grounded answer and model', async () => {
  const groq = createGroqClient({
    apiKey: 'test-groq-key',
    model: 'llama-3.3-70b-versatile',
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          model: 'llama-3.3-70b-versatile',
          choices: [{ message: { content: 'Use /api/knowledge/crawl [1].' } }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
  });

  const result = await groq.generateRagAnswer({
    question: 'How do I index a site?',
    chunks: [{ pageUrl: 'https://example.com/docs', content: 'Call /api/knowledge/crawl.' }],
  });

  assert.equal(result.answer, 'Use /api/knowledge/crawl [1].');
  assert.equal(result.model, 'llama-3.3-70b-versatile');
});

test('createKnowledgeService orchestrates crawl, embed, and ask', async () => {
  const saved = { chunks: [] };
  const now = new Date();
  const fakeRepo = {
    async departmentExists(id) {
      return id === 1;
    },
    async upsertProcessingSource({ departmentId, createdBy, rootUrl, maxPages, maxDepth }) {
      return {
        id: '11111111-1111-4111-8111-111111111111',
        department_id: departmentId,
        created_by: createdBy,
        root_url: rootUrl,
        status: 'processing',
        max_pages: maxPages,
        max_depth: maxDepth,
        pages_crawled: 0,
        chunks_count: 0,
        error_message: null,
        created_at: now,
        updated_at: now,
      };
    },
    async replaceSourceChunks({ sourceId, pagesCrawled, chunks, pages }) {
      saved.chunks = chunks;
      saved.pages = pages;
      return {
        id: sourceId,
        department_id: 1,
        created_by: null,
        root_url: 'https://example.com',
        status: 'completed',
        max_pages: 10,
        max_depth: 1,
        pages_crawled: pagesCrawled,
        chunks_count: chunks.length,
        error_message: null,
        created_at: now,
        updated_at: now,
      };
    },
    async markSourceFailed() {},
    async searchSimilarChunks() {
      return [
        {
          id: '22222222-2222-4222-8222-222222222222',
          sourceId: '11111111-1111-4111-8111-111111111111',
          departmentId: 1,
          pageUrl: 'https://example.com/pricing',
          pageTitle: 'Pricing',
          chunkIndex: 0,
          content: 'Starter plan is $29/mo.',
          tokenEstimate: 7,
          similarity: 0.94,
        },
      ];
    },
  };

  const service = createKnowledgeService({
    repo: fakeRepo,
    getClients: () => ({
      geekflare: {
        async crawlSite() {
          return [{ url: 'https://example.com/pricing', title: 'Pricing', content: '# Pricing\n\nStarter plan is $29/mo.' }];
        },
      },
      embeddings: {
        async embedTexts(texts) {
          return texts.map(() => new Array(384).fill(0.01));
        },
        async embedQuery() {
          return new Array(384).fill(0.01);
        },
      },
      groq: {
        async generateRagAnswer({ chunks }) {
          return { answer: `Answer from ${chunks[0].pageUrl}`, model: 'llama-3.3-70b-versatile' };
        },
      },
    }),
  });

  const source = await service.crawlAndEmbed({
    url: 'https://example.com',
    departmentId: 1,
    maxPages: 10,
    maxDepth: 1,
  });
  assert.equal(source.status, 'completed');
  assert.equal(source.chunksCount, 1);
  assert.equal(saved.chunks[0].embedding.length, 384);
  assert.equal(saved.pages[0].content, '# Pricing\n\nStarter plan is $29/mo.');

  const askResult = await service.ask({ question: 'How much?', departmentId: 1 });
  assert.equal(askResult.citations[0], 'https://example.com/pricing');
  assert.match(askResult.answer, /https:\/\/example\.com\/pricing/);
});

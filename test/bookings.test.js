import assert from 'node:assert/strict';
import test from 'node:test';
import { createBookingSchema } from '../src/modules/bookings/bookings.schema.js';
import { WIDGET_SYSTEM_PROMPT } from '../src/modules/demo/demo.routes.js';
import { createKnowledgeService } from '../src/modules/knowledge/knowledge.service.js';

const future = () => new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

test('createBookingSchema accepts a valid future booking', () => {
  const parsed = createBookingSchema.parse({
    name: ' Priya ',
    email: 'priya@example.com',
    phone: '+91 98765 43210',
    preferredAt: future(),
    timezone: 'Asia/Kolkata',
  });
  assert.equal(parsed.name, 'Priya');
});

test('createBookingSchema rejects past dates, bad emails and bad phones', () => {
  const base = { name: 'A', email: 'a@example.com', preferredAt: future() };
  const past = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  assert.equal(createBookingSchema.safeParse({ ...base, preferredAt: past }).success, false);
  assert.equal(createBookingSchema.safeParse({ ...base, email: 'nope' }).success, false);
  assert.equal(createBookingSchema.safeParse({ ...base, phone: '<script>' }).success, false);
  assert.equal(createBookingSchema.safeParse({ ...base, extra: 1 }).success, false);
});

test('knowledge.ask passes a custom system prompt to the LLM', async () => {
  let received;
  const service = createKnowledgeService({
    repo: { async searchSimilarChunks() { return []; } },
    getClients: () => ({
      embeddings: { async embedQuery() { return []; } },
      groq: {
        async generateRagAnswer(args) {
          received = args;
          return { answer: 'ok', model: 'fake' };
        },
      },
    }),
  });

  await service.ask({ question: 'Hi', sourceId: 'x', systemPrompt: WIDGET_SYSTEM_PROMPT });
  assert.equal(received.systemPrompt, WIDGET_SYSTEM_PROMPT);

  await service.ask({ question: 'Hi', sourceId: 'x' });
  assert.equal('systemPrompt' in received, false);
});

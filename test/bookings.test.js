import assert from 'node:assert/strict';
import test from 'node:test';
import { createBookingMailer } from '../src/modules/bookings/booking-mailer.js';
import { createBookingScheduler } from '../src/modules/bookings/booking-scheduler.js';
import { createBookingSchema } from '../src/modules/bookings/bookings.schema.js';
import { createMailtrapClient } from '../src/modules/bookings/mailtrap.client.js';
import { createDemoLinkCipher } from '../src/modules/demo/demo-link.js';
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

test('createMailtrapClient discovers sandbox inbox once and posts emails with Bearer token', async () => {
  const calls = [];
  const client = createMailtrapClient({
    apiToken: 'test-token-123',
    mode: 'sandbox',
    fromEmail: 'noreply@example.com',
    fromName: 'MetaMate Test',
    fetchImpl: async (url, init) => {
      calls.push({ url, method: init.method, headers: init.headers, body: init.body ? JSON.parse(init.body) : null });
      if (url === 'https://mailtrap.io/api/accounts') {
        return new Response(JSON.stringify([{ id: 42 }]), { status: 200 });
      }
      if (url === 'https://mailtrap.io/api/accounts/42/inboxes') {
        return new Response(JSON.stringify([{ id: 9876 }]), { status: 200 });
      }
      if (url === 'https://sandbox.api.mailtrap.io/api/send/9876') {
        return new Response(JSON.stringify({ success: true, message_ids: ['m1'] }), { status: 200 });
      }
      return new Response('Not found', { status: 404 });
    },
  });

  await client.sendEmail({
    toEmail: 'visitor@example.com',
    toName: 'Visitor',
    subject: 'First',
    text: 'Hello 1',
    html: '<p>Hello 1</p>',
  });
  await client.sendEmail({
    toEmail: 'visitor@example.com',
    toName: 'Visitor',
    subject: 'Second',
    text: 'Hello 2',
    html: '<p>Hello 2</p>',
  });

  // Accounts + inboxes are fetched once and cached; two send POSTs follow.
  assert.equal(calls.length, 4);
  assert.equal(calls[2].url, 'https://sandbox.api.mailtrap.io/api/send/9876');
  assert.equal(calls[2].headers.Authorization, 'Bearer test-token-123');
  assert.equal(calls[2].body.to[0].email, 'visitor@example.com');
  assert.equal(calls[3].url, 'https://sandbox.api.mailtrap.io/api/send/9876');
});

test('createBookingMailer formats confirmation & 3-minute reminder emails with /video-meet link', async () => {
  const sent = [];
  const demoLink = createDemoLinkCipher('0123456789abcdef0123456789abcdef');
  const mailer = createBookingMailer({
    mailClient: {
      async sendEmail(payload) {
        sent.push(payload);
        return { success: true };
      },
    },
    demoLink,
    publicAppUrl: 'http://localhost:5173/',
    reminderLeadMinutes: 3,
  });

  const productId = '11111111-1111-4111-8111-111111111111';

  await mailer.sendBookingConfirmation({
    productId,
    productName: 'Acme CRM',
    name: 'Priya <script>',
    email: 'priya@example.com',
    preferredAt: new Date('2026-12-15T10:30:00Z'),
    timezone: 'Asia/Kolkata',
    notes: 'Show <billing> dashboard',
  });
  await mailer.sendBookingReminder({
    productId,
    productName: 'Acme CRM',
    name: 'Priya',
    email: 'priya@example.com',
    preferredAt: new Date('2026-12-15T10:30:00Z'),
    timezone: 'Asia/Kolkata',
  });

  assert.equal(sent.length, 2);
  assert.match(sent[0].subject, /Demo Confirmed: Acme CRM/);
  assert.match(sent[0].html, /&lt;script&gt;/);
  assert.match(sent[0].html, /&lt;billing&gt;/);
  const confirmMatch = sent[0].text.match(/http:\/\/localhost:5173\/video-meet\?demo=([^\s]+)/);
  assert.ok(confirmMatch, 'Expected /video-meet?demo= link in confirmation text');
  assert.equal(demoLink.decryptId(decodeURIComponent(confirmMatch[1])), productId);

  assert.match(sent[1].subject, /Starting in 3 minutes: Acme CRM Live Demo/);
  const reminderMatch = sent[1].html.match(/http:\/\/localhost:5173\/video-meet\?demo=([^"&]+)/);
  assert.ok(reminderMatch, 'Expected /video-meet?demo= link in reminder HTML');
  assert.equal(demoLink.decryptId(decodeURIComponent(reminderMatch[1])), productId);
});

test('createBookingScheduler marks sent reminders and records delivery failures', async () => {
  const markedSent = [];
  const recordedErrors = [];
  let pollCount = 0;

  const bookingsRepo = {
    async findAndClaimDueReminders() {
      pollCount += 1;
      if (pollCount > 1) return [];
      return [
        {
          id: 'b1',
          product_id: '11111111-1111-4111-8111-111111111111',
          product_name: 'Acme CRM',
          name: 'Ok Visitor',
          email: 'ok@example.com',
          preferred_at: new Date(),
          timezone: 'UTC',
          notes: null,
        },
        {
          id: 'b2',
          product_id: '11111111-1111-4111-8111-111111111111',
          product_name: 'Acme CRM',
          name: 'Fail Visitor',
          email: 'fail@example.com',
          preferred_at: new Date(),
          timezone: 'UTC',
          notes: null,
        },
      ];
    },
    async markReminderSent(id) {
      markedSent.push(id);
    },
    async recordReminderError(id, msg) {
      recordedErrors.push({ id, msg });
    },
  };

  const scheduler = createBookingScheduler({
    bookingsRepo,
    mailer: {
      async sendBookingReminder({ email }) {
        if (email === 'fail@example.com') throw new Error('Mailtrap 429 rate limit');
      },
    },
  });

  const sentCount = await scheduler.runOnce();
  assert.equal(sentCount, 1);
  assert.deepEqual(markedSent, ['b1']);
  assert.deepEqual(recordedErrors, [{ id: 'b2', msg: 'Mailtrap 429 rate limit' }]);
});

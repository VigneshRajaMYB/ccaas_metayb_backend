import assert from 'node:assert/strict';
import test from 'node:test';
import { createDemoLinkCipher } from '../src/modules/demo/demo-link.js';
import { createLiveService } from '../src/modules/live/live.service.js';

const SECRET = 'test-demo-link-secret-at-least-32-chars';
const PRODUCT = { id: 'p1', name: 'Acme', source_status: 'completed' };

function setup({ live = 0, failRoom = false } = {}) {
  const rows = new Map();
  const calls = [];
  const repo = {
    async countLive() { return live; },
    async create({ productId, visitorName }) {
      const id = '3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e';
      rows.set(id, { id, product_id: productId, product_name: 'Acme', room_name: `demo-${id}`, visitor_name: visitorName, status: 'active', started_at: new Date() });
      return { id, roomName: `demo-${id}` };
    },
    async getById(id) { return rows.get(id) ?? null; },
    async requestHuman(id, reason) {
      const row = rows.get(id);
      if (row?.status !== 'active') return false;
      Object.assign(row, { status: 'human_requested', human_request_reason: reason });
      return true;
    },
    async markHumanJoined(id, userId) { Object.assign(rows.get(id), { status: 'human_joined', human_agent_id: userId }); },
    async markEnded(id) { const row = rows.get(id); if (row) row.status = 'ended'; },
    async markEndedByRoom(room) { for (const row of rows.values()) if (row.room_name === room) row.status = 'ended'; },
    async listByStatus() { return [...rows.values()]; },
  };
  const livekit = {
    wsUrl: 'wss://example.livekit.cloud',
    async createRoom(name) { if (failRoom) throw new Error('boom'); calls.push(['createRoom', name]); },
    async dispatchAgent(room, meta) { calls.push(['dispatch', room, meta]); },
    async createToken(opts) { calls.push(['token', opts]); return `jwt-${opts.identity}`; },
    async sendData(room, payload) { calls.push(['data', room, payload]); },
    async deleteRoom(room) { calls.push(['deleteRoom', room]); },
  };
  const sessionLink = createDemoLinkCipher(SECRET, 'metamate-live-session');
  const service = createLiveService({ repo, getLiveKit: () => livekit, sessionLink, maxLiveDemos: 2 });
  return { service, rows, calls, sessionLink };
}

test('startSession creates a room, dispatches the agent and returns a visitor token', async () => {
  const { service, calls, sessionLink } = setup();
  const join = await service.startSession({ product: PRODUCT, visitorName: 'Priya' });

  assert.equal(join.livekitUrl, 'wss://example.livekit.cloud');
  assert.match(join.participantToken, /^jwt-visitor-/);
  assert.equal(sessionLink.decryptId(join.sessionToken), '3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e');
  assert.deepEqual(calls.find((c) => c[0] === 'dispatch')[2], { sessionId: '3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e' });
  assert.equal(calls.find((c) => c[0] === 'token')[1].role, 'visitor');
});

test('session tokens are not valid product links (separate keys)', async () => {
  const { service } = setup();
  const join = await service.startSession({ product: PRODUCT, visitorName: 'Priya' });
  assert.equal(createDemoLinkCipher(SECRET).decryptId(join.sessionToken), null);
});

test('startSession refuses when busy or not ready, and cleans up on LiveKit failure', async () => {
  await assert.rejects(setup({ live: 2 }).service.startSession({ product: PRODUCT, visitorName: 'A' }), (e) => e.statusCode === 503);
  await assert.rejects(
    setup().service.startSession({ product: { ...PRODUCT, source_status: 'failed' }, visitorName: 'A' }),
    (e) => e.statusCode === 409,
  );
  const failing = setup({ failRoom: true });
  await assert.rejects(failing.service.startSession({ product: PRODUCT, visitorName: 'A' }), (e) => e.statusCode === 502);
  assert.equal([...failing.rows.values()][0].status, 'ended');
});

test('visitor can request a human once; the room is notified', async () => {
  const { service, calls } = setup();
  const join = await service.startSession({ product: PRODUCT, visitorName: 'A' });

  assert.deepEqual(await service.requestHumanByVisitor(join.sessionToken, 'pricing question'), { status: 'human_requested' });
  assert.deepEqual(await service.requestHumanByVisitor(join.sessionToken), { status: 'human_requested' });
  assert.equal(calls.filter((c) => c[0] === 'data' && c[2].type === 'human_requested').length, 1);
  await assert.rejects(service.requestHumanByVisitor('garbage'), (e) => e.statusCode === 404);
});

test('a team member joins with a human token; ended calls cannot be joined', async () => {
  const { service, calls } = setup();
  const join = await service.startSession({ product: PRODUCT, visitorName: 'A' });
  const id = '3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e';

  const human = await service.joinAsHuman(id, { id: 'u1', email: 'john.doe@metayb.ai' });
  const tokenCall = calls.filter((c) => c[0] === 'token').at(-1)[1];
  assert.equal(tokenCall.role, 'human');
  assert.equal(tokenCall.name, 'John Doe');
  assert.equal(human.session.status, 'human_joined');
  assert.ok(join.sessionToken);

  await service.endSession(id);
  assert.ok(calls.some((c) => c[0] === 'deleteRoom'));
  await assert.rejects(service.joinAsHuman(id, { id: 'u1', email: 'x@y.z' }), (e) => e.statusCode === 409);
});

test('room_finished webhook marks the session ended', async () => {
  const { service, rows } = setup();
  await service.startSession({ product: PRODUCT, visitorName: 'A' });
  const row = [...rows.values()][0];
  await service.handleWebhookEvent({ event: 'room_finished', room: { name: row.room_name } });
  assert.equal(row.status, 'ended');
});

test('visitor tokens can chat (data) but not share their screen; specialists can do both', async () => {
  const { createLiveKitClient } = await import('../src/modules/live/livekit.client.js');
  const client = createLiveKitClient({
    wsUrl: 'wss://example.livekit.cloud',
    httpUrl: 'https://example.livekit.cloud',
    apiKey: 'APIkey',
    apiSecret: 'a-test-secret-that-is-long-enough-123456',
    agentName: 'metamate-demo',
  });
  const grants = async (role) => {
    const jwt = await client.createToken({ roomName: 'demo-x', identity: `${role}-1`, name: 'X', role });
    return JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString()).video;
  };

  const visitor = await grants('visitor');
  assert.equal(visitor.canPublishData, true);
  assert.equal(visitor.room, 'demo-x');
  assert.ok(!visitor.canPublishSources.includes('screen_share'));

  const human = await grants('human');
  assert.equal(human.canPublishData, true);
  assert.ok(human.canPublishSources.includes('screen_share'));
});

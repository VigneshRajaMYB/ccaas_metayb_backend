import assert from 'node:assert/strict';
import test from 'node:test';
import { createDemoLinkCipher } from '../src/modules/demo/demo-link.js';
import { createLiveService } from '../src/modules/live/live.service.js';

const SECRET = 'test-demo-link-secret-at-least-32-chars';
const PRODUCT = { id: 'p1', name: 'Acme', source_status: 'completed' };

function setup({ live = 0, failRoom = false, abandoned = [], liveRooms = [], previous = [], failToken = false, failAfterClaim = false } = {}) {
  const rows = new Map();
  const calls = [];
  const old = new Date(Date.now() - 10 * 60 * 1000);
  for (const id of abandoned) rows.set(id, { id, room_name: `demo-${id}`, status: 'active', started_at: old });
  for (const prev of previous) rows.set(prev.id, { room_name: `demo-${prev.id}`, status: 'active', started_at: new Date(), ...prev });
  const open = () => [...rows.values()].filter((r) => r.status !== 'ended');
  const repo = {
    async countLive() { return live + open().length; },
    async listOpen() { return open().map(({ id, room_name, started_at, visitor_email }) => ({ id, room_name, started_at, visitor_email: visitor_email ?? null })); },
    async create({ productId, visitorName }) {
      const id = '3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e';
      rows.set(id, { id, product_id: productId, product_name: 'Acme', room_name: `demo-${id}`, visitor_name: visitorName, status: 'active', started_at: new Date() });
      return { id, roomName: `demo-${id}` };
    },
    async getById(id) {
      if (failAfterClaim && rows.get(id)?.status === 'human_joined') throw new Error('db hiccup');
      return rows.get(id) ?? null;
    },
    async requestHuman(id, reason, departmentId = null) {
      const row = rows.get(id);
      if (row?.status !== 'active') return false;
      Object.assign(row, { status: 'human_requested', human_request_reason: reason, department_id: departmentId });
      return true;
    },
    async markHumanJoined(id, userId) {
      const row = rows.get(id);
      const free = ['active', 'human_requested'].includes(row?.status);
      if (!free && !(row?.status === 'human_joined' && row.human_agent_id === userId)) return false;
      Object.assign(row, { status: 'human_joined', human_agent_id: userId });
      return true;
    },
    async listDepartments() { return [{ id: 1, name: 'SALES' }, { id: 2, name: 'FINANCE' }]; },
    async releaseHumanClaim(id, userId) {
      const row = rows.get(id);
      if (row?.status === 'human_joined' && row.human_agent_id === userId) Object.assign(row, { status: 'human_requested', human_agent_id: null });
    },
    async touchHuman(id, userId) { const row = rows.get(id); return row?.status === 'human_joined' && row.human_agent_id === userId; },
    async touchAgent(userId) { calls.push(['touch', userId]); },
    async listIncomingForAgent(userId) {
      return userId === 'ghost' ? null : { agentStatus: 'ready', inCall: false, sessions: [...rows.values()].filter((r) => r.status === 'human_requested') };
    },
    async markEnded(id) { const row = rows.get(id); if (row) row.status = 'ended'; },
    async markEndedByRoom(room) { for (const row of rows.values()) if (row.room_name === room) row.status = 'ended'; },
    async listByStatus() { return [...rows.values()]; },
  };
  const livekit = {
    wsUrl: 'wss://example.livekit.cloud',
    async createRoom(name) { if (failRoom) throw new Error('boom'); calls.push(['createRoom', name]); },
    async dispatchAgent(room, meta) { calls.push(['dispatch', room, meta]); },
    async createToken(opts) { if (failToken && opts.role === 'human') throw new Error('bad key'); calls.push(['token', opts]); return `jwt-${opts.identity}`; },
    async sendData(room, payload) { calls.push(['data', room, payload]); },
    async deleteRoom(room) { calls.push(['deleteRoom', room]); },
    async listRooms(names) {
      return names.filter((n) => liveRooms.includes(n)).map((name) => ({ name, numParticipants: 2 }));
    },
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

test('startSession returns the call time limit', async () => {
  const before = Date.now();
  const join = await setup().service.startSession({ product: PRODUCT, visitorName: 'Priya' });
  assert.equal(join.maxCallMinutes, 12);
  const endsIn = Date.parse(join.endsAt) - before;
  assert.ok(endsIn >= 12 * 60_000 && endsIn < 12 * 60_000 + 5_000);
});

test("starting a new call ends the same visitor's previous call (same browser or same email)", async () => {
  const { service, rows, calls, sessionLink } = setup({
    previous: [
      { id: 'a1b2c3d4-0000-4000-8000-000000000001' },
      { id: 'a1b2c3d4-0000-4000-8000-000000000002', visitor_email: 'priya@acme.com' },
      { id: 'a1b2c3d4-0000-4000-8000-000000000003', visitor_email: 'someone@else.com' },
    ],
  });
  await service.startSession({
    product: PRODUCT,
    visitorName: 'Priya',
    visitorEmail: 'Priya@Acme.com',
    previousSessionToken: sessionLink.encryptId('a1b2c3d4-0000-4000-8000-000000000001'),
  });
  assert.equal(rows.get('a1b2c3d4-0000-4000-8000-000000000001').status, 'ended');
  assert.equal(rows.get('a1b2c3d4-0000-4000-8000-000000000002').status, 'ended');
  assert.equal(rows.get('a1b2c3d4-0000-4000-8000-000000000003').status, 'active');
  assert.ok(calls.some((c) => c[0] === 'deleteRoom' && c[1] === 'demo-a1b2c3d4-0000-4000-8000-000000000001'));
  assert.ok(calls.some((c) => c[0] === 'data' && c[2].type === 'call_ended'));
});

test('startSession frees slots held by calls whose LiveKit room is gone', async () => {
  const { service, rows } = setup({ abandoned: ['old-a', 'old-b'] });
  const join = await service.startSession({ product: PRODUCT, visitorName: 'Priya' });
  assert.match(join.participantToken, /^jwt-visitor-/);
  assert.equal(rows.get('old-a').status, 'ended');
  assert.equal(rows.get('old-b').status, 'ended');

  // Calls whose rooms still have people in them keep their slots.
  const busy = setup({ abandoned: ['old-a', 'old-b'], liveRooms: ['demo-old-a', 'demo-old-b'] });
  await assert.rejects(busy.service.startSession({ product: PRODUCT, visitorName: 'A' }), (e) => e.statusCode === 503);
  assert.equal(busy.rows.get('old-a').status, 'active');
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

test('a call can only be taken by one specialist; the same one may rejoin', async () => {
  const { service } = setup();
  await service.startSession({ product: PRODUCT, visitorName: 'A' });
  const id = '3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e';

  await service.joinAsHuman(id, { id: 'u1', email: 'one@metayb.ai' });
  await assert.rejects(
    service.joinAsHuman(id, { id: 'u2', email: 'two@metayb.ai' }),
    (e) => e.statusCode === 409 && /already taken/.test(e.message),
  );
  const again = await service.joinAsHuman(id, { id: 'u1', email: 'one@metayb.ai' });
  assert.equal(again.session.status, 'human_joined');
});

test('handover requests keep a valid department and drop unknown ones', async () => {
  const valid = setup();
  const join = await valid.service.startSession({ product: PRODUCT, visitorName: 'A' });
  await valid.service.requestHumanByVisitor(join.sessionToken, 'invoice question', 2);
  assert.equal([...valid.rows.values()][0].department_id, 2);

  const unknown = setup();
  const join2 = await unknown.service.startSession({ product: PRODUCT, visitorName: 'B' });
  await unknown.service.requestHumanByVisitor(join2.sessionToken, 'x', 99);
  assert.equal([...unknown.rows.values()][0].department_id, null);
});

test('incoming calls record the heartbeat and are formatted for the workspace', async () => {
  const { service, calls } = setup();
  const join = await service.startSession({ product: PRODUCT, visitorName: 'Priya' });
  await service.requestHumanByVisitor(join.sessionToken, 'pricing', 1);

  const incoming = await service.listIncoming('u1');
  assert.ok(calls.some((c) => c[0] === 'touch' && c[1] === 'u1'));
  assert.equal(incoming.agentStatus, 'ready');
  assert.equal(incoming.sessions[0].visitorName, 'Priya');
  assert.equal(incoming.sessions[0].departmentId, 1);
  await assert.rejects(service.listIncoming('ghost'), (e) => e.statusCode === 401);
});

test('the meeting link rejoins the same call with a fresh token, until it ends', async () => {
  const { service, rows, sessionLink } = setup();
  const join = await service.startSession({ product: PRODUCT, visitorName: 'Priya' });

  const again = await service.joinAsVisitor(join.sessionToken);
  assert.match(again.participantToken, /^jwt-visitor-3f2b8c1e/);
  assert.equal(again.visitorName, 'Priya');
  assert.equal(again.status, 'active');
  assert.ok(again.endsAt);

  // After a handover there is no countdown.
  rows.get('3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e').status = 'human_joined';
  assert.equal((await service.joinAsVisitor(join.sessionToken)).endsAt, null);

  rows.get('3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e').status = 'ended';
  await assert.rejects(service.joinAsVisitor(join.sessionToken), (e) => e.statusCode === 410);
  await assert.rejects(service.joinAsVisitor('nonsense'), (e) => e.statusCode === 404);
  await assert.rejects(service.joinAsVisitor(sessionLink.encryptId('a1b2c3d4-0000-4000-8000-00000000ffff')), (e) => e.statusCode === 404);
});

test('an AI call past its time limit cannot be rejoined', async () => {
  const { service, rows } = setup();
  const join = await service.startSession({ product: PRODUCT, visitorName: 'Priya' });
  rows.get('3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e').started_at = new Date(Date.now() - 14 * 60_000);
  await assert.rejects(service.joinAsVisitor(join.sessionToken), (e) => e.statusCode === 410);
});

test('only the specialist in the call can send its heartbeat', async () => {
  const { service, rows } = setup();
  await service.startSession({ product: PRODUCT, visitorName: 'Priya' });
  const id = '3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e';
  Object.assign(rows.get(id), { status: 'human_joined', human_agent_id: 'u1' });
  await service.heartbeat(id, 'u1');
  await assert.rejects(service.heartbeat(id, 'u2'), (e) => e.statusCode === 409);
});

test('a failed join never leaves the call stuck as taken', async () => {
  const id = '3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e';

  // The call link can't be made: nothing is claimed.
  const noToken = setup({ failToken: true });
  await noToken.service.startSession({ product: PRODUCT, visitorName: 'A' });
  await noToken.service.requestHuman(id, "talk to a person");
  await assert.rejects(noToken.service.joinAsHuman(id, { id: 'u1', email: 'one@metayb.ai' }));
  assert.equal(noToken.rows.get(id).status, 'human_requested');
  assert.ok(!noToken.calls.some((c) => c[0] === 'data' && c[2].type === 'human_joining'));

  // Something fails after the claim: the claim is released, so it can be taken again.
  const afterClaim = setup({ failAfterClaim: true });
  await afterClaim.service.startSession({ product: PRODUCT, visitorName: 'A' });
  await afterClaim.service.requestHuman(id, "talk to a person");
  await assert.rejects(
    afterClaim.service.joinAsHuman(id, { id: 'u1', email: 'one@metayb.ai' }),
    (e) => e.statusCode === 503,
  );
  assert.equal(afterClaim.rows.get(id).status, 'human_requested');
  assert.equal(afterClaim.rows.get(id).human_agent_id, null);
});

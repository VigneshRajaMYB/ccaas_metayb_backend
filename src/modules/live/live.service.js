import { formatLiveSession } from './live.repo.js';

const ABANDONED_GRACE_MS = 2 * 60 * 1000;

const httpError = (statusCode, message) => Object.assign(new Error(message), { statusCode });

const displayNameFromEmail = (email) =>
  String(email || 'Specialist')
    .split('@')[0]
    .split(/[._-]+/)
    .filter(Boolean)
    .map((part) => part[0].toUpperCase() + part.slice(1))
    .join(' ') || 'Specialist';

/**
 * Live demo calls: start a room with the AI agent, human handover, and ending calls.
 * `getLiveKit` is lazy so the API still runs when LiveKit isn't configured.
 */
export function createLiveService({
  repo,
  getLiveKit,
  sessionLink,
  productLink,
  maxLiveDemos,
  analytics,
  maxCallMinutes = 12,
  logger,
}) {
  const notify = async (roomName, payload) => {
    try {
      await getLiveKit().sendData(roomName, payload);
    } catch (error) {
      logger?.warn({ err: error, roomName }, 'Could not send room data message');
    }
  };

  // A call that never closed cleanly (tab closed before the agent joined, agent crash, LiveKit
  // project switched) would otherwise hold a demo slot for hours. When the limit looks full,
  // end any open call older than the grace period whose room is gone or empty in LiveKit.
  const releaseAbandoned = async () => {
    const cutoff = Date.now() - ABANDONED_GRACE_MS;
    const candidates = (await repo.listOpen()).filter((s) => new Date(s.started_at).getTime() < cutoff);
    if (!candidates.length) return 0;

    let rooms;
    try {
      rooms = await getLiveKit().listRooms(candidates.map((s) => s.room_name));
    } catch (error) {
      logger?.warn({ err: error }, 'Could not check LiveKit rooms for abandoned calls');
      return 0;
    }
    const occupied = new Set(rooms.filter((r) => r.numParticipants > 0).map((r) => r.name));
    const abandoned = candidates.filter((s) => !occupied.has(s.room_name));
    for (const s of abandoned) await repo.markEnded(s.id);
    if (abandoned.length) logger?.info({ count: abandoned.length }, 'Released abandoned live demos');
    return abandoned.length;
  };

  // Ends a call for everyone: the room is deleted, which disconnects the visitor, any
  // specialist and the AI agent.
  const closeCall = async (session) => {
    await notify(session.room_name, { type: 'call_ended', by: 'system' });
    await repo.markEnded(session.id);
    try {
      await getLiveKit().deleteRoom(session.room_name);
    } catch (error) {
      logger?.warn({ err: error, sessionId: session.id }, 'Could not delete LiveKit room');
      throw httpError(502, 'Could not end the call. Please try again.');
    }
  };

  // Starting a new call ends the same visitor's earlier one (same browser, or same email),
  // so a refresh, a second tab or a retry never holds more than one demo slot.
  const replacePreviousCalls = async ({ previousSessionToken, visitorEmail }) => {
    const previousId = previousSessionToken ? sessionLink.decryptId(previousSessionToken) : null;
    const email = visitorEmail?.toLowerCase();
    if (!previousId && !email) return;
    const open = await repo.listOpen();
    const mine = open.filter((s) => s.id === previousId || (email && s.visitor_email === email));
    for (const session of mine) await closeCall(session);
    if (mine.length) logger?.info({ count: mine.length }, "Ended the visitor's previous live demo");
  };

  const getActive = async (id) => {
    const session = await repo.getById(id);
    if (!session) throw httpError(404, 'This call was not found');
    if (session.status === 'ended') throw httpError(409, 'This call has already ended');
    return session;
  };

  return {
    async startSession({ product, visitorName, visitorEmail, previousSessionToken }) {
      if (product.source_status !== 'completed') {
        throw httpError(409, "This product's demo is still being prepared.");
      }
      await replacePreviousCalls({ previousSessionToken, visitorEmail });
      const isFull = async () => (await repo.countLive()) >= maxLiveDemos;
      if ((await isFull()) && ((await releaseAbandoned()) === 0 || (await isFull()))) {
        throw httpError(503, 'All our demo hosts are busy right now. Please schedule a demo for later.');
      }

      const livekit = getLiveKit();
      const { id, roomName } = await repo.create({ productId: product.id, visitorName, visitorEmail });

      try {
        await livekit.createRoom(roomName);
        await livekit.dispatchAgent(roomName, { sessionId: id });
        const participantToken = await livekit.createToken({
          roomName,
          identity: `visitor-${id}`,
          name: visitorName,
          metadata: { role: 'visitor' },
          role: 'visitor',
        });

        return {
          livekitUrl: livekit.wsUrl,
          participantToken,
          sessionToken: sessionLink.encryptId(id),
          productName: product.name,
          maxCallMinutes,
          endsAt: new Date(Date.now() + maxCallMinutes * 60_000).toISOString(),
        };
      } catch (error) {
        logger?.error({ err: error, sessionId: id }, 'Failed to start live demo');
        await repo.markEnded(id);
        throw httpError(502, 'We could not start the video demo. Please try again or schedule for later.');
      }
    },

    /**
     * The visitor opens (or refreshes) their /video-meet?token= link: a fresh LiveKit token
     * for the same call. The same identity is reused, so a second tab replaces the first.
     */
    async joinAsVisitor(sessionToken) {
      const id = sessionLink.decryptId(sessionToken);
      const session = id ? await repo.getById(id) : null;
      if (!session) throw httpError(404, 'This demo link is not valid.');

      const startedAt = new Date(session.started_at).getTime();
      const withAi = session.status === 'active' || session.status === 'human_requested';
      // With the AI, a call can't outlast the time limit; with a specialist, allow up to 2 hours.
      const expiresAt = startedAt + (withAi ? (maxCallMinutes + 1) * 60_000 : 2 * 60 * 60_000);
      if (session.status === 'ended' || Date.now() > expiresAt) {
        throw httpError(410, 'This demo has ended.');
      }

      const participantToken = await getLiveKit().createToken({
        roomName: session.room_name,
        identity: `visitor-${session.id}`,
        name: session.visitor_name,
        metadata: { role: 'visitor' },
        role: 'visitor',
      });
      return {
        livekitUrl: getLiveKit().wsUrl,
        participantToken,
        sessionToken,
        productName: session.product_name,
        visitorName: session.visitor_name,
        status: session.status,
        maxCallMinutes,
        // Only while MetaMate is in the call; after a handover the call has no countdown.
        endsAt: withAi ? new Date(startedAt + maxCallMinutes * 60_000).toISOString() : null,
        demoToken: productLink ? productLink.encryptId(session.product_id) : '',
      };
    },

    async requestHumanByVisitor(sessionToken, reason, departmentId) {
      const id = sessionLink.decryptId(sessionToken);
      if (!id) throw httpError(404, 'This call was not found');
      const result = await this.requestHuman(id, reason, departmentId);
      if (result.firstRequest) {
        // Re-read the call for the department the handover was actually routed to.
        const session = await repo.getById(id);
        await analytics
          ?.recordQuestion({
            channel: 'live_call',
            category: 'escalation',
            question: reason || 'Visitor pressed "Talk to a human"',
            searched: false,
            liveSessionId: id,
            productId: session?.product_id,
            departmentId: session?.department_id ?? undefined,
            askedBy: session?.visitor_name,
          })
          .catch((error) => logger?.warn({ err: error, sessionId: id }, 'Could not record escalation analytics'));
      }
      return { status: result.status };
    },

    async requestHuman(id, reason, departmentId) {
      const session = await getActive(id);
      if (session.status !== 'active') return { status: session.status };

      // Unknown or inactive departments fall back to the product's department.
      const departments = departmentId ? await repo.listDepartments() : [];
      const routedTo = departments.some((d) => d.id === departmentId) ? departmentId : null;

      const firstRequest = await repo.requestHuman(id, reason, routedTo);
      if (firstRequest) {
        await notify(session.room_name, { type: 'human_requested', reason: reason ?? null });
      }
      return { status: 'human_requested', firstRequest: Boolean(firstRequest) };
    },

    async joinAsHuman(id, user) {
      const session = await getActive(id);
      const name = displayNameFromEmail(user.email);
      // The call link first: if it can't be made, nothing has been claimed yet.
      const token = await getLiveKit().createToken({
        roomName: session.room_name,
        identity: `human-${user.id}`,
        name,
        metadata: { role: 'human' },
        role: 'human',
      });

      if (!(await repo.markHumanJoined(id, user.id))) {
        const latest = await repo.getById(id);
        if (latest?.status === 'ended') throw httpError(409, 'This call has already ended');
        throw httpError(409, 'Another specialist has already taken this call');
      }
      logger?.info({ sessionId: id, userId: user.id }, 'Specialist claimed the call');

      try {
        // Tells MetaMate (it hands over and leaves) and the visitor ("… is joining").
        await notify(session.room_name, { type: 'human_joining', name });
        return {
          livekitUrl: getLiveKit().wsUrl,
          participantToken: token,
          session: formatLiveSession(await repo.getById(id)),
        };
      } catch (error) {
        // They never got the call link: put the call back in the queue so it can be taken again.
        logger?.error({ err: error, sessionId: id }, 'Join failed after claiming the call; releasing it');
        await repo.releaseHumanClaim(id, user.id).catch(() => {});
        throw httpError(503, 'Could not open the call. Please try again.');
      }
    },

    async endSession(id) {
      const session = await repo.getById(id);
      if (!session) throw httpError(404, 'This call was not found');
      await closeCall(session);
    },

    async endSessionByVisitor(sessionToken) {
      const id = sessionLink.decryptId(sessionToken);
      if (!id) throw httpError(404, 'This call was not found');
      await this.endSession(id);
    },

    /** The specialist's call page is still open (keeps them "in a call"). */
    async heartbeat(id, userId) {
      if (!(await repo.touchHuman(id, userId))) {
        throw httpError(409, 'You are not in this call, or it has ended.');
      }
    },

    /** Calls offered to this specialist now; also records that their workspace is open. */
    async listIncoming(userId) {
      await repo.touchAgent(userId);
      const incoming = await repo.listIncomingForAgent(userId);
      if (!incoming) throw httpError(401, 'User not found');
      return { ...incoming, sessions: incoming.sessions.map(formatLiveSession) };
    },

    async listQueue(statuses) {
      return (await repo.listByStatus(statuses)).map(formatLiveSession);
    },

    async handleWebhookEvent(event) {
      if (event?.event === 'room_finished' && event.room?.name) {
        await repo.markEndedByRoom(event.room.name);
      }
    },
  };
}

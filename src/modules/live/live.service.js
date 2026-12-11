import { formatLiveSession } from './live.repo.js';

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
export function createLiveService({ repo, getLiveKit, sessionLink, maxLiveDemos, analytics, logger }) {
  const notify = async (roomName, payload) => {
    try {
      await getLiveKit().sendData(roomName, payload);
    } catch (error) {
      logger?.warn({ err: error, roomName }, 'Could not send room data message');
    }
  };

  const getActive = async (id) => {
    const session = await repo.getById(id);
    if (!session) throw httpError(404, 'This call was not found');
    if (session.status === 'ended') throw httpError(409, 'This call has already ended');
    return session;
  };

  return {
    async startSession({ product, visitorName, visitorEmail }) {
      if (product.source_status !== 'completed') {
        throw httpError(409, "This product's demo is still being prepared.");
      }
      if ((await repo.countLive()) >= maxLiveDemos) {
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
        };
      } catch (error) {
        logger?.error({ err: error, sessionId: id }, 'Failed to start live demo');
        await repo.markEnded(id);
        throw httpError(502, 'We could not start the video demo. Please try again or schedule for later.');
      }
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

      if (!(await repo.markHumanJoined(id, user.id))) {
        const latest = await repo.getById(id);
        if (latest?.status === 'ended') throw httpError(409, 'This call has already ended');
        throw httpError(409, 'Another specialist has already taken this call');
      }
      const token = await getLiveKit().createToken({
        roomName: session.room_name,
        identity: `human-${user.id}`,
        name,
        metadata: { role: 'human' },
        role: 'human',
      });
      await notify(session.room_name, { type: 'human_joining', name });

      return {
        livekitUrl: getLiveKit().wsUrl,
        participantToken: token,
        session: formatLiveSession(await repo.getById(id)),
      };
    },

    async endSession(id) {
      const session = await repo.getById(id);
      if (!session) throw httpError(404, 'This call was not found');
      await repo.markEnded(id);
      try {
        await getLiveKit().deleteRoom(session.room_name);
      } catch (error) {
        logger?.warn({ err: error, sessionId: id }, 'Could not delete LiveKit room');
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

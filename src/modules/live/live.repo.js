import { randomUUID } from 'node:crypto';
import { and, asc, eq, gt, inArray, ne } from 'drizzle-orm';
import { createOrm, liveSessions, products, users } from '../../db/index.js';

// Sessions older than this no longer count as "live", even if no end event arrived.
const STALE_AFTER_MS = 2 * 60 * 60 * 1000;

const columns = {
  id: liveSessions.id,
  product_id: liveSessions.product_id,
  product_name: products.name,
  room_name: liveSessions.room_name,
  visitor_name: liveSessions.visitor_name,
  visitor_email: liveSessions.visitor_email,
  status: liveSessions.status,
  human_request_reason: liveSessions.human_request_reason,
  human_requested_at: liveSessions.human_requested_at,
  human_agent_id: liveSessions.human_agent_id,
  human_agent_email: users.email,
  human_joined_at: liveSessions.human_joined_at,
  started_at: liveSessions.started_at,
  ended_at: liveSessions.ended_at,
};

export function formatLiveSession(row) {
  const iso = (value) => (value ? value.toISOString() : null);
  return {
    id: row.id,
    productId: row.product_id,
    productName: row.product_name,
    roomName: row.room_name,
    visitorName: row.visitor_name,
    visitorEmail: row.visitor_email ?? null,
    status: row.status,
    humanRequestReason: row.human_request_reason ?? null,
    humanRequestedAt: iso(row.human_requested_at),
    humanAgentEmail: row.human_agent_email ?? null,
    humanJoinedAt: iso(row.human_joined_at),
    startedAt: iso(row.started_at),
    endedAt: iso(row.ended_at),
  };
}

/**
 * Drizzle repository for live demo sessions.
 */
export function createLiveRepo(db) {
  const orm = createOrm(db);
  const select = () =>
    orm
      .select(columns)
      .from(liveSessions)
      .innerJoin(products, eq(products.id, liveSessions.product_id))
      .leftJoin(users, eq(users.id, liveSessions.human_agent_id));

  const notStale = () => gt(liveSessions.started_at, new Date(Date.now() - STALE_AFTER_MS));

  return {
    async create({ productId, visitorName, visitorEmail }) {
      const id = randomUUID();
      const roomName = `demo-${id}`;
      await orm.insert(liveSessions).values({
        id,
        product_id: productId,
        room_name: roomName,
        visitor_name: visitorName,
        visitor_email: visitorEmail ? visitorEmail.toLowerCase() : null,
      });
      return { id, roomName };
    },

    async getById(id) {
      const [row] = await select().where(eq(liveSessions.id, id)).limit(1);
      return row ?? null;
    },

    async countLive() {
      const rows = await orm
        .select({ id: liveSessions.id })
        .from(liveSessions)
        .where(and(ne(liveSessions.status, 'ended'), notStale()));
      return rows.length;
    },

    async listByStatus(statuses) {
      return select()
        .where(and(inArray(liveSessions.status, statuses), notStale()))
        .orderBy(asc(liveSessions.human_requested_at), asc(liveSessions.started_at));
    },

    async requestHuman(id, reason) {
      const updated = await orm
        .update(liveSessions)
        .set({ status: 'human_requested', human_request_reason: reason ?? null, human_requested_at: new Date() })
        .where(and(eq(liveSessions.id, id), eq(liveSessions.status, 'active')))
        .returning({ id: liveSessions.id });
      return updated.length > 0;
    },

    async markHumanJoined(id, userId) {
      await orm
        .update(liveSessions)
        .set({ status: 'human_joined', human_agent_id: userId, human_joined_at: new Date() })
        .where(and(eq(liveSessions.id, id), ne(liveSessions.status, 'ended')));
    },

    async markEnded(id) {
      await orm
        .update(liveSessions)
        .set({ status: 'ended', ended_at: new Date() })
        .where(and(eq(liveSessions.id, id), ne(liveSessions.status, 'ended')));
    },

    async markEndedByRoom(roomName) {
      await orm
        .update(liveSessions)
        .set({ status: 'ended', ended_at: new Date() })
        .where(and(eq(liveSessions.room_name, roomName), ne(liveSessions.status, 'ended')));
    },
  };
}

import { randomUUID } from 'node:crypto';
import { and, asc, eq, gt, inArray, ne, or, sql } from 'drizzle-orm';
import { createOrm, departmentMaster, liveSessions, products, users } from '../../db/index.js';

// Sessions older than this no longer count as "live", even if no end event arrived.
// The app passes the call time limit plus a little slack.
const DEFAULT_STALE_AFTER_MS = 2 * 60 * 60 * 1000;

/**
 * SQL condition: the user (alias `u`) is in a call right now. Their call page checks in
 * every 20 seconds, so a closed tab stops counting within a minute.
 */
const IN_CALL = `
  EXISTS (
    SELECT 1 FROM live_sessions c
    WHERE c.human_agent_id = u.id AND c.status = 'human_joined'
      AND c.human_last_seen_at > now() - interval '60 seconds'
  )`;

/**
 * SQL condition: the user (alias `u`) can take a call right now. They chose "ready",
 * their workspace checked in within the last 30 seconds (so a closed tab doesn't
 * count), and they are not already in a call.
 */
const READY_AGENT = `
  u.agent_status = 'ready'
  AND u.agent_last_seen_at > now() - interval '30 seconds'
  AND NOT ${IN_CALL}`;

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
  department_id: liveSessions.department_id,
  department_name: departmentMaster.name,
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
    departmentId: row.department_id ?? null,
    departmentName: row.department_name ?? null,
    startedAt: iso(row.started_at),
    endedAt: iso(row.ended_at),
  };
}

/**
 * Drizzle repository for live demo sessions.
 */
export function createLiveRepo(db, { staleAfterMs = DEFAULT_STALE_AFTER_MS } = {}) {
  const orm = createOrm(db);
  const select = () =>
    orm
      .select(columns)
      .from(liveSessions)
      .innerJoin(products, eq(products.id, liveSessions.product_id))
      .leftJoin(users, eq(users.id, liveSessions.human_agent_id))
      .leftJoin(departmentMaster, eq(departmentMaster.id, liveSessions.department_id));

  const notStale = () => gt(liveSessions.started_at, new Date(Date.now() - staleAfterMs));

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

    /** Calls the AI is in (it leaves once a specialist takes over), for the concurrency limit. */
    async countLive() {
      const rows = await orm
        .select({ id: liveSessions.id })
        .from(liveSessions)
        .where(and(inArray(liveSessions.status, ['active', 'human_requested']), notStale()));
      return rows.length;
    },

    /** Calls still counted as live, so they can be checked against LiveKit's real rooms. */
    async listOpen() {
      return orm
        .select({
          id: liveSessions.id,
          room_name: liveSessions.room_name,
          started_at: liveSessions.started_at,
          visitor_email: liveSessions.visitor_email,
        })
        .from(liveSessions)
        .where(and(ne(liveSessions.status, 'ended'), notStale()));
    },

    async listByStatus(statuses) {
      return select()
        .where(and(inArray(liveSessions.status, statuses), or(eq(liveSessions.status, 'ended'), notStale())))
        .orderBy(asc(liveSessions.human_requested_at), asc(liveSessions.started_at));
    },

    /**
     * Mark the call as waiting for a human, routed to `departmentId`. Without one, it
     * uses the product's knowledge-source department (may be none: any team member).
     */
    async requestHuman(id, reason, departmentId = null) {
      const updated = await orm
        .update(liveSessions)
        .set({
          status: 'human_requested',
          human_request_reason: reason ?? null,
          human_requested_at: new Date(),
          department_id:
            departmentId ??
            sql`(SELECT ks.department_id FROM products p
                 JOIN knowledge_sources ks ON ks.id = p.knowledge_source_id
                 WHERE p.id = live_sessions.product_id)`,
        })
        .where(and(eq(liveSessions.id, id), eq(liveSessions.status, 'active')))
        .returning({ id: liveSessions.id });
      return updated.length > 0;
    },

    /**
     * Claim the call for one specialist. Only one can win: it fails when another
     * specialist is already in the call. The same specialist may rejoin.
     */
    async markHumanJoined(id, userId) {
      const updated = await orm
        .update(liveSessions)
        .set({ status: 'human_joined', human_agent_id: userId, human_joined_at: new Date(), human_last_seen_at: new Date() })
        .where(and(
          eq(liveSessions.id, id),
          or(
            inArray(liveSessions.status, ['active', 'human_requested']),
            and(eq(liveSessions.status, 'human_joined'), eq(liveSessions.human_agent_id, userId)),
          ),
        ))
        .returning({ id: liveSessions.id });
      return updated.length > 0;
    },

    /**
     * Undo a claim whose join failed before the specialist got their call link, so the
     * call goes back to the queue instead of looking "taken" by someone who isn't there.
     */
    async releaseHumanClaim(id, userId) {
      await orm
        .update(liveSessions)
        .set({ status: 'human_requested', human_agent_id: null, human_joined_at: null, human_last_seen_at: null })
        .where(and(
          eq(liveSessions.id, id),
          eq(liveSessions.status, 'human_joined'),
          eq(liveSessions.human_agent_id, userId),
        ));
    },

    /** The specialist's call page is still open. False if it isn't their call (or it ended). */
    async touchHuman(id, userId) {
      const updated = await orm
        .update(liveSessions)
        .set({ human_last_seen_at: new Date() })
        .where(and(
          eq(liveSessions.id, id),
          eq(liveSessions.status, 'human_joined'),
          eq(liveSessions.human_agent_id, userId),
        ))
        .returning({ id: liveSessions.id });
      return updated.length > 0;
    },

    async listDepartments() {
      return orm
        .select({ id: departmentMaster.id, name: departmentMaster.name, description: departmentMaster.description })
        .from(departmentMaster)
        .where(eq(departmentMaster.active, true))
        .orderBy(asc(departmentMaster.id));
    },

    /** The workspace of this user is open (heartbeat for "ready"). */
    async touchAgent(userId) {
      await db.query('UPDATE users SET agent_last_seen_at = now() WHERE id = $1', [userId]);
    },

    /** How many specialists can take a call now: in `departmentId`, and in total. */
    async countReadyAgents(departmentId = null) {
      const { rows } = await db.query(
        `SELECT
           count(*) FILTER (WHERE EXISTS (
             SELECT 1 FROM user_department_mapping m
             WHERE m.user_id = u.id AND m.active AND m.department_id = $1::int
           ))::int AS in_department,
           count(*)::int AS total
         FROM users u
         WHERE ${READY_AGENT}`,
        [departmentId],
      );
      return { inDepartment: rows[0].in_department, total: rows[0].total };
    },

    /**
     * Calls waiting for this specialist: only while they are ready, and only calls for
     * one of their departments, calls with no department, or calls for a department
     * where nobody is ready right now (so a customer is never left with no one).
     */
    async listIncomingForAgent(userId) {
      const { rows: [agent] } = await db.query(
        `SELECT u.agent_status,
                (${READY_AGENT}) AS ready,
                ${IN_CALL} AS in_call,
                COALESCE(array_agg(m.department_id) FILTER (WHERE m.department_id IS NOT NULL), '{}') AS department_ids
         FROM users u
         LEFT JOIN user_department_mapping m ON m.user_id = u.id AND m.active
         WHERE u.id = $1
         GROUP BY u.id`,
        [userId],
      );
      if (!agent) return null;
      const result = { agentStatus: agent.agent_status, inCall: agent.in_call, sessions: [] };
      if (!agent.ready) return result;

      const { rows } = await db.query(
        `SELECT ls.id FROM live_sessions ls
         WHERE ls.status = 'human_requested'
           AND ls.started_at > now() - interval '2 hours'
           AND (
             ls.department_id IS NULL
             OR ls.department_id = ANY($1::int[])
             OR NOT EXISTS (
               SELECT 1 FROM users u
               JOIN user_department_mapping m
                 ON m.user_id = u.id AND m.active AND m.department_id = ls.department_id
               WHERE ${READY_AGENT}
             )
           )`,
        [agent.department_ids],
      );
      if (rows.length) {
        result.sessions = await select()
          .where(inArray(liveSessions.id, rows.map((row) => row.id)))
          .orderBy(asc(liveSessions.human_requested_at));
      }
      return result;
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

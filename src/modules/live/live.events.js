const CHANNEL = 'live_sessions_changed';
/** WebSocket subprotocol; the access token travels as a second protocol (never in the URL, so never in logs). */
export const WS_PROTOCOL = 'metamate.v1';
const PING_MS = 25_000;
const MAX_RETRY_MS = 30_000;

/**
 * Real-time push to the specialists' workspaces. A database trigger NOTIFYs whenever a
 * call starts or changes status (whether the API or the agent worker changed it); this
 * relays that to every connected WebSocket. Messages carry no personal data: clients
 * refetch their own (department-filtered) list when told something changed.
 */
export function createLiveEvents({ db, logger }) {
  const sockets = new Set();
  let client = null;
  let stopped = false;
  let retryMs = 1000;
  let retryTimer = null;

  const broadcast = (message) => {
    const data = JSON.stringify(message);
    for (const socket of sockets) {
      if (socket.readyState === socket.OPEN) socket.send(data);
    }
  };

  const onNotification = (notification) => {
    if (notification.channel !== CHANNEL) return;
    try {
      const { id, status } = JSON.parse(notification.payload);
      broadcast({ type: 'sessions_changed', id, status });
    } catch {
      // ignore malformed payloads
    }
  };

  const dropClient = () => {
    if (!client) return;
    const old = client;
    client = null;
    old.removeListener('notification', onNotification);
    old.release(true);
  };

  const scheduleReconnect = () => {
    dropClient();
    if (stopped || retryTimer) return;
    retryTimer = setTimeout(() => {
      retryTimer = null;
      listen();
    }, retryMs);
    retryMs = Math.min(retryMs * 2, MAX_RETRY_MS);
  };

  async function listen() {
    if (stopped || typeof db?.connect !== 'function') return;
    try {
      client = await db.connect();
      client.on('notification', onNotification);
      client.once('error', (error) => {
        logger?.warn({ err: error }, 'Live events listener lost its database connection');
        scheduleReconnect();
      });
      await client.query(`LISTEN ${CHANNEL}`);
      retryMs = 1000;
    } catch (error) {
      logger?.warn({ err: error }, 'Live events listener could not start; retrying');
      scheduleReconnect();
    }
  }

  // Keep connections alive through proxies, and drop ones that stopped answering.
  const pinger = setInterval(() => {
    for (const socket of sockets) {
      if (socket.isAlive === false) {
        socket.terminate();
        continue;
      }
      socket.isAlive = false;
      socket.ping();
    }
  }, PING_MS);
  pinger.unref?.();

  return {
    start: listen,

    /** A specialist's workspace connected. */
    add(socket) {
      socket.isAlive = true;
      socket.on('pong', () => {
        socket.isAlive = true;
      });
      socket.on('close', () => sockets.delete(socket));
      socket.on('error', () => sockets.delete(socket));
      sockets.add(socket);
      socket.send(JSON.stringify({ type: 'hello' }));
    },

    broadcast,

    async close() {
      stopped = true;
      clearInterval(pinger);
      clearTimeout(retryTimer);
      for (const socket of sockets) socket.close(1001, 'Server shutting down');
      sockets.clear();
      if (client) {
        await client.query(`UNLISTEN ${CHANNEL}`).catch(() => {});
        dropClient();
      }
    },
  };
}

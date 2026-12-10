import { buildApp } from './app.js';
import { createDbPool } from './config/db.js';
import { readServerConfig } from './config/server.js';

async function start() {
  const { host, port, ...appConfig } = readServerConfig();
  const db = createDbPool();
  const app = buildApp({ db, ...appConfig });

  db.on('error', (error) => app.log.error({ err: error }, 'Idle database connection failed'));
  app.addHook('onClose', async () => db.end());

  try {
    await db.query('SELECT 1');
    await app.listen({ host, port });
  } catch (error) {
    await app.close();
    throw error;
  }

  const shutdown = async () => {
    try {
      await app.close();
    } catch (error) {
      app.log.error({ err: error }, 'Shutdown failed');
      process.exitCode = 1;
    }
  };

  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}

start().catch((error) => {
  console.error('API startup failed:', error);
  process.exitCode = 1;
});

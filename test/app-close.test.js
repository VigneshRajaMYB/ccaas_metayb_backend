import assert from 'node:assert/strict';
import test from 'node:test';
import { buildApp } from '../src/app.js';

// Like pg.Pool: end() waits until every checked-out client has been released.
function fakePool() {
  let checkedOut = 0;
  let onIdle = null;
  return {
    async query() {
      return { rows: [] };
    },
    async connect() {
      checkedOut += 1;
      return {
        on() {},
        once() {},
        removeListener() {},
        async query() {
          return { rows: [] };
        },
        release() {
          checkedOut -= 1;
          if (checkedOut === 0) onIdle?.();
        },
      };
    },
    end() {
      return checkedOut === 0 ? Promise.resolve() : new Promise((resolve) => (onIdle = resolve));
    },
  };
}

test('the API shuts down promptly (the real-time listener lets go of its database connection)', async () => {
  const db = fakePool();
  const app = buildApp({ db, jwtSecret: 'j'.repeat(48), demoLinkSecret: 'd'.repeat(48), logger: false });
  app.addHook('onClose', async () => db.end()); // as server.js does
  await app.ready();
  await new Promise((resolve) => setImmediate(resolve)); // let the listener check out its client

  const closed = await Promise.race([
    app.close().then(() => true),
    new Promise((resolve) => setTimeout(() => resolve(false), 2000)),
  ]);
  assert.equal(closed, true, 'app.close() hung: node --watch could never restart the API');
});

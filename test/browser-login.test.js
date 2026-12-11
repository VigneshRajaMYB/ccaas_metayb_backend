import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { chromium } from 'playwright';
import { attemptDemoLogin } from '../src/agent/demo-login.js';
import { createSiteGuard } from '../src/agent/site-guard.js';

function startTestLoginServer() {
  const server = http.createServer((req, res) => {
    if (req.method === 'GET' && req.url === '/login') {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end(`
        <!doctype html>
        <html>
          <body>
            <h1>Demo Sign In</h1>
            <form method="POST" action="/login">
              <input type="email" name="email" placeholder="Work email" required />
              <input type="password" name="password" placeholder="Password" required />
              <button type="submit">Sign in</button>
            </form>
          </body>
        </html>
      `);
      return;
    }

    if (req.method === 'POST' && req.url === '/login') {
      let body = '';
      req.on('data', (chunk) => {
        body += chunk;
      });
      req.on('end', () => {
        const params = new URLSearchParams(body);
        if (params.get('email') === 'demo@example.com' && params.get('password') === 'DemoPass123!') {
          res.writeHead(302, {
            Location: '/dashboard',
            'Set-Cookie': 'demo_session=ok; Path=/',
          });
          res.end();
        } else {
          res.writeHead(200, { 'Content-Type': 'text/html' });
          res.end(`
            <!doctype html>
            <html>
              <body>
                <p>Invalid credentials</p>
                <form method="POST" action="/login">
                  <input type="email" name="email" />
                  <input type="password" name="password" />
                  <button type="submit">Sign in</button>
                </form>
              </body>
            </html>
          `);
        }
      });
      return;
    }

    if (req.method === 'GET' && req.url === '/dashboard') {
      const authed = String(req.headers.cookie || '').includes('demo_session=ok');
      res.writeHead(authed ? 200 : 401, { 'Content-Type': 'text/html' });
      res.end(
        authed
          ? '<!doctype html><html><head><title>Demo Dashboard</title></head><body><h1>Welcome to Demo Workspace</h1><p>Revenue Analytics</p></body></html>'
          : 'Unauthorized',
      );
      return;
    }

    res.writeHead(404);
    res.end('Not found');
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({
        server,
        baseUrl: `http://127.0.0.1:${addr.port}`,
      });
    });
  });
}

test('attemptDemoLogin signs into a login form and reaches the authenticated dashboard', async (t) => {
  const { server, baseUrl } = await startTestLoginServer();
  let browser;
  try {
    try {
      browser = await chromium.launch({ headless: true });
    } catch (error) {
      t.skip(`Playwright Chromium binary not available in this environment: ${error.message}`);
      return;
    }

    const context = await browser.newContext();
    const page = await context.newPage();

    const okGuard = createSiteGuard(`${baseUrl}/dashboard`, [`${baseUrl}/login`]);
    // Override local IP block for localhost HTTP test server by testing through a mock guard.
    const testGuard = {
      rootUrl: `${baseUrl}/dashboard`,
      baseHost: '127.0.0.1',
      resolve(raw) {
        try {
          return new URL(raw, this.rootUrl).toString();
        } catch {
          return null;
        }
      },
      isAllowed(raw) {
        return this.resolve(raw) !== null;
      },
    };
    assert.equal(okGuard.isAllowed('http://127.0.0.1/login'), false);

    const result = await attemptDemoLogin(page, {
      loginUrl: `${baseUrl}/login`,
      websiteUrl: `${baseUrl}/dashboard`,
      email: 'demo@example.com',
      password: 'DemoPass123!',
      guard: testGuard,
    });

    assert.equal(result.ok, true);
    assert.equal(result.authenticated, true);
    assert.match(result.url, /\/dashboard$/);
    assert.equal(await page.locator('h1').textContent(), 'Welcome to Demo Workspace');

    const badResult = await attemptDemoLogin(page, {
      loginUrl: `${baseUrl}/login`,
      websiteUrl: `${baseUrl}/dashboard`,
      email: 'demo@example.com',
      password: 'WrongPassword!',
      guard: testGuard,
    });
    assert.equal(badResult.ok, false);
    assert.equal(badResult.authenticated, false);
  } finally {
    await browser?.close().catch(() => {});
    server.close();
  }
});

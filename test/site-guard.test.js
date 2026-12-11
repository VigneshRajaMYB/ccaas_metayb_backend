import assert from 'node:assert/strict';
import test from 'node:test';
import { createSiteGuard } from '../src/agent/site-guard.js';

test('site guard allows the product host, www and subdomains', () => {
  const guard = createSiteGuard('https://www.acme.com/products');
  assert.equal(guard.resolve('https://acme.com/pricing'), 'https://acme.com/pricing');
  assert.equal(guard.resolve('https://www.acme.com/'), 'https://www.acme.com/');
  assert.equal(guard.resolve('https://docs.acme.com/start'), 'https://docs.acme.com/start');
  assert.equal(guard.resolve('/about'), 'https://www.acme.com/about');
  assert.equal(guard.resolve('features'), 'https://www.acme.com/features');
});

test('site guard refuses other sites, look-alikes and unsafe schemes', () => {
  const guard = createSiteGuard('https://www.acme.com');
  for (const url of [
    'https://evil.com',
    'https://evilacme.com',
    'https://acme.com.evil.com/',
    'https://user:pw@acme.com/',
    'javascript:alert(1)',
    'file:///etc/passwd',
    'data:text/html,hi',
    'http://127.0.0.1/',
    '',
    '   ',
    null,
  ]) {
    assert.equal(guard.resolve(url), null, String(url));
  }
});

test('site guard on a subdomain product does not open the parent domain', () => {
  const guard = createSiteGuard('https://app.acme.com');
  assert.ok(guard.isAllowed('https://eu.app.acme.com'));
  assert.equal(guard.isAllowed('https://acme.com'), false);
});

test('site guard permits explicitly supplied login URL host', () => {
  const guard = createSiteGuard('https://app.acme.com', ['https://auth.acme.com/login']);
  assert.equal(guard.isAllowed('https://auth.acme.com/login'), true);
  assert.equal(guard.isAllowed('https://evil.com/login'), false);
});

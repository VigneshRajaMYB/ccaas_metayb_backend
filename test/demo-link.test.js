import assert from 'node:assert/strict';
import test from 'node:test';
import { createDemoLinkCipher, createTextCipher } from '../src/modules/demo/demo-link.js';

const SECRET = 'test-demo-link-secret-at-least-32-chars';
const ID = '3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e';

test('encryptId/decryptId round-trips a product id with a URL-safe token', () => {
  const cipher = createDemoLinkCipher(SECRET);
  const token = cipher.encryptId(ID);
  assert.match(token, /^[A-Za-z0-9_-]+$/);
  assert.ok(!token.includes(ID));
  assert.equal(cipher.decryptId(token), ID);
});

test('each token is unique (random IV) but decrypts to the same id', () => {
  const cipher = createDemoLinkCipher(SECRET);
  const a = cipher.encryptId(ID);
  const b = cipher.encryptId(ID);
  assert.notEqual(a, b);
  assert.equal(cipher.decryptId(a), cipher.decryptId(b));
});

test('decryptId rejects tampered tokens, other secrets, and garbage', () => {
  const cipher = createDemoLinkCipher(SECRET);
  const token = cipher.encryptId(ID);
  // Flip one ciphertext byte (editing the last base64 char can hit unused padding bits).
  const bytes = Buffer.from(token, 'base64url');
  bytes[bytes.length - 1] ^= 0x01;
  const tampered = bytes.toString('base64url');

  assert.equal(cipher.decryptId(tampered), null);
  assert.equal(createDemoLinkCipher(`${SECRET}-other`).decryptId(token), null);
  assert.equal(cipher.decryptId('not-a-token'), null);
  assert.equal(cipher.decryptId(''), null);
  assert.equal(cipher.decryptId(undefined), null);
});

test('decryptId rejects valid ciphertext that is not a UUID', () => {
  const cipher = createDemoLinkCipher(SECRET);
  assert.equal(cipher.decryptId(cipher.encryptId('not-a-uuid')), null);
});

test('createDemoLinkCipher requires a 32+ character secret', () => {
  assert.throws(() => createDemoLinkCipher('short'));
});

test('createTextCipher encrypts and decrypts arbitrary secrets with purpose isolation', () => {
  const authCipher = createTextCipher(SECRET, 'metamate-demo-auth');
  const otherCipher = createTextCipher(SECRET, 'other-purpose');
  const encrypted = authCipher.encryptText('welcome@123!');

  assert.notEqual(encrypted, 'welcome@123!');
  assert.equal(authCipher.decryptText(encrypted), 'welcome@123!');
  assert.equal(otherCipher.decryptText(encrypted), null);
});

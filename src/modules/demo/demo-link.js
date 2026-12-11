import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';

const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 12;
const TAG_LENGTH = 16;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Encrypts and decrypts arbitrary UTF-8 strings using AES-256-GCM with an HKDF-derived key.
 * Token = base64url(iv | authTag | ciphertext).
 */
export function createTextCipher(secret, purpose = 'metamate-text') {
  if (!secret || secret.length < 32) {
    throw new Error('Demo link secret must be at least 32 characters');
  }

  // `purpose` separates keys so tokens/secrets encrypted for one purpose cannot decrypt under another.
  const key = Buffer.from(hkdfSync('sha256', secret, Buffer.alloc(0), purpose, 32));

  return {
    encryptText(plaintext) {
      const iv = randomBytes(IV_LENGTH);
      const cipher = createCipheriv(ALGORITHM, key, iv);
      const ciphertext = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()]);
      return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString('base64url');
    },

    decryptText(token) {
      if (typeof token !== 'string' || !token) return null;
      try {
        const raw = Buffer.from(token, 'base64url');
        if (raw.length <= IV_LENGTH + TAG_LENGTH) return null;

        const iv = raw.subarray(0, IV_LENGTH);
        const tag = raw.subarray(IV_LENGTH, IV_LENGTH + TAG_LENGTH);
        const ciphertext = raw.subarray(IV_LENGTH + TAG_LENGTH);

        const decipher = createDecipheriv(ALGORITHM, key, iv);
        decipher.setAuthTag(tag);
        return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
      } catch {
        return null;
      }
    },
  };
}

/**
 * Encrypts product ids into opaque, tamper-proof, URL-safe demo link tokens.
 */
export function createDemoLinkCipher(secret, purpose = 'metamate-demo-link') {
  const cipher = createTextCipher(secret, purpose);

  return {
    encryptId(id) {
      return cipher.encryptText(id);
    },

    decryptId(token) {
      const id = cipher.decryptText(token);
      return id && UUID_PATTERN.test(id) ? id : null;
    },
  };
}

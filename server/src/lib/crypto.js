import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual, createHmac } from 'node:crypto';
import { env } from '../config/env.js';

export const sha256 = (value) => createHash('sha256').update(value).digest('hex');

/** URL-safe random token with `bytes` of entropy. */
export const randomToken = (bytes = 32) => randomBytes(bytes).toString('base64url');

export const safeEqual = (a, b) => {
  const ab = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  return ab.length === bb.length && timingSafeEqual(ab, bb);
};

export const hmacSha256Hex = (secret, payload) => createHmac('sha256', secret).update(payload).digest('hex');

// ---- AES-256-GCM for secrets we must be able to read back (e.g. GitHub tokens) ----

const getKey = () => {
  if (!env.ENCRYPTION_KEY) {
    throw new Error('ENCRYPTION_KEY is not configured; cannot store third-party secrets.');
  }
  return Buffer.from(env.ENCRYPTION_KEY, 'hex');
};

/** Returns `iv.tag.ciphertext`, each part base64url. */
export const encryptSecret = (plaintext) => {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', getKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [iv, tag, ciphertext].map((b) => b.toString('base64url')).join('.');
};

export const decryptSecret = (payload) => {
  const [iv, tag, ciphertext] = String(payload).split('.').map((p) => Buffer.from(p, 'base64url'));
  if (!iv || !tag || !ciphertext) throw new Error('Malformed encrypted secret');
  const decipher = createDecipheriv('aes-256-gcm', getKey(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
};

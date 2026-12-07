import { encryptSecret, decryptSecret, hmacSha256Hex, safeEqual } from '../../src/lib/crypto.js';
import { __test, AIProviderError } from '../../src/services/ai.service.js';
import { AIOutputError } from '../../src/services/ai/schema.js';
import { buildUserCodePrompt } from '../../src/utils/prompts.js';

describe('secret encryption', () => {
  it('round-trips and uses a fresh IV each time', () => {
    const a = encryptSecret('ghp_secret');
    const b = encryptSecret('ghp_secret');
    expect(a).not.toBe(b);
    expect(decryptSecret(a)).toBe('ghp_secret');
  });

  it('detects tampering (GCM auth tag)', () => {
    const [iv, tag, ct] = encryptSecret('ghp_secret').split('.');
    const flipped = Buffer.from(ct, 'base64url');
    flipped[0] ^= 1;
    expect(() => decryptSecret([iv, tag, flipped.toString('base64url')].join('.'))).toThrow();
  });

  it('compares signatures safely', () => {
    const sig = hmacSha256Hex('k', 'body');
    expect(safeEqual(sig, hmacSha256Hex('k', 'body'))).toBe(true);
    expect(safeEqual(sig, hmacSha256Hex('k', 'body2'))).toBe(false);
    expect(safeEqual(sig, 'short')).toBe(false);
  });
});

describe('AI retry classification', () => {
  const { isRetryable } = __test;
  it.each([
    [{ status: 429 }, true],
    [{ status: 429, code: 'insufficient_quota' }, false],
    [{ status: 503 }, true],
    [{ status: 400 }, false],
    [{ status: 401 }, false],
    [{ code: 'ECONNRESET' }, true],
    [new AIOutputError('bad json'), true],
    [new AIProviderError('no key', { retryable: false }), false],
    [Object.assign(new Error('t'), { name: 'TimeoutError' }), true],
  ])('%o -> %s', (err, expected) => {
    expect(isRetryable(err)).toBe(expected);
  });

  it('uses only the mock provider when AI_PROVIDER=mock', () => {
    expect(__test.providerChain()).toEqual(['mock']);
  });
});

describe('prompt construction', () => {
  it('wraps code in a random boundary the code cannot predict', () => {
    const a = buildUserCodePrompt('x', 'JavaScript');
    const b = buildUserCodePrompt('x', 'JavaScript');
    const boundary = (p) => p.match(/<<<(CODE-[0-9a-f]+)/)[1];
    expect(boundary(a)).not.toBe(boundary(b));
    expect(a).toContain(`${boundary(a)}>>>`);
  });
});

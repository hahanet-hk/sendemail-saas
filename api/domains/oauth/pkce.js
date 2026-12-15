import crypto from 'node:crypto';

/** @param {string} verifier */
export function s256Challenge(verifier) {
  return crypto.createHash('sha256').update(verifier, 'ascii').digest('base64url');
}

/**
 * Constant-time compare of PKCE S256 challenge.
 * @param {string} verifier
 * @param {string} expectedChallenge
 */
export function verifyS256(verifier, expectedChallenge) {
  if (!verifier || !expectedChallenge) return false;
  const actual = s256Challenge(verifier);
  const a = Buffer.from(actual);
  const b = Buffer.from(String(expectedChallenge));
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

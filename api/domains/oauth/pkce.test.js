import test from 'node:test';
import assert from 'node:assert/strict';
import { s256Challenge, verifyS256 } from './pkce.js';

test('s256Challenge matches RFC 7636 example shape', () => {
  // Known verifier → challenge (base64url SHA-256)
  const verifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
  const challenge = s256Challenge(verifier);
  assert.equal(challenge, 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
  assert.equal(verifyS256(verifier, challenge), true);
  assert.equal(verifyS256('wrong-verifier', challenge), false);
  assert.equal(verifyS256('', challenge), false);
});

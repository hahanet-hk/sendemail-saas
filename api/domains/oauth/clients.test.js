import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseRedirectUris,
  isRedirectAllowed,
  isPostLogoutRedirectAllowed,
  verifyClientSecret,
  mintClientSecret,
} from './clients.js';
import { sha256 } from '../../auth.js';

test('parseRedirectUris accepts array and JSON string', () => {
  assert.deepEqual(parseRedirectUris(['a', 'b']), ['a', 'b']);
  assert.deepEqual(
    parseRedirectUris(JSON.stringify(['http://127.0.0.1:3001/auth/callback'])),
    ['http://127.0.0.1:3001/auth/callback']
  );
  assert.deepEqual(parseRedirectUris('not-json'), []);
});

test('isRedirectAllowed is exact-match only', () => {
  const client = {
    redirect_uris: [
      'http://127.0.0.1:3001/auth/callback',
      'https://checkemail.ai/auth/callback',
    ],
  };
  assert.equal(isRedirectAllowed(client, 'http://127.0.0.1:3001/auth/callback'), true);
  assert.equal(isRedirectAllowed(client, 'https://checkemail.ai/auth/callback'), true);
  assert.equal(isRedirectAllowed(client, 'https://evil.example/auth/callback'), false);
  assert.equal(isRedirectAllowed(client, 'http://127.0.0.1:3001/auth/callback/'), false);
});

test('isPostLogoutRedirectAllowed allows same-origin / and /auth/login only', () => {
  const client = {
    redirect_uris: [
      'http://127.0.0.1:3001/auth/callback',
      'https://checkemail.ai/auth/callback',
    ],
  };
  assert.equal(isPostLogoutRedirectAllowed(client, 'http://127.0.0.1:3001/auth/login'), true);
  assert.equal(isPostLogoutRedirectAllowed(client, 'http://127.0.0.1:3001/'), true);
  assert.equal(isPostLogoutRedirectAllowed(client, 'https://checkemail.ai/auth/login'), true);
  assert.equal(isPostLogoutRedirectAllowed(client, 'https://checkemail.ai/'), true);
  assert.equal(isPostLogoutRedirectAllowed(client, 'https://evil.example/auth/login'), false);
  assert.equal(isPostLogoutRedirectAllowed(client, 'https://checkemail.ai/auth/callback'), false);
  assert.equal(isPostLogoutRedirectAllowed(client, 'https://checkemail.ai/auth/login?x=1'), false);
  assert.equal(isPostLogoutRedirectAllowed(client, 'https://checkemail.ai/auth/login#frag'), false);
  assert.equal(isPostLogoutRedirectAllowed(client, ''), false);
});

test('verifyClientSecret uses sha256 hash compare', () => {
  const { raw, hash } = mintClientSecret();
  assert.equal(hash, sha256(raw));
  assert.equal(verifyClientSecret({ client_secret_hash: hash }, raw), true);
  assert.equal(verifyClientSecret({ client_secret_hash: hash }, 'wrong'), false);
  assert.equal(verifyClientSecret({ client_secret_hash: hash }, ''), false);
});

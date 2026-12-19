import test from 'node:test';
import assert from 'node:assert/strict';
import { gatewayBrandForRequest, requestHost, requestIssuer } from './request_brand.js';

test('requestHost prefers forwarded host and strips port', () => {
  assert.equal(
    requestHost({ headers: { host: 'auth.sendemail.ai', 'x-forwarded-host': 'auth.checkemail.ai:443' } }),
    'auth.checkemail.ai'
  );
});

test('auth.checkemail.ai uses Checkemail brand and issuer', () => {
  const req = { headers: { host: 'auth.checkemail.ai' } };
  const brand = gatewayBrandForRequest(req);
  assert.equal(brand.id, 'checkemail');
  assert.equal(brand.brand, 'Checkemail');
  assert.equal(requestIssuer(req), 'https://auth.checkemail.ai');
});

test('unknown host falls back to SendEmail issuer', () => {
  const req = { headers: { host: '127.0.0.1:8096' } };
  const brand = gatewayBrandForRequest(req);
  assert.equal(brand.id, 'sendemail');
  assert.equal(brand.brand, 'SendEmail Auth');
  assert.equal(requestIssuer(req).startsWith('https://'), true);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { buildAutomationDispatchPayload } from './automation_dispatch_payload.js';

test('buildAutomationDispatchPayload uses recipients and transactional mode', () => {
  const payload = buildAutomationDispatchPayload({
    dispatchUid: 'uid-1',
    tenant: { id: 42, name: 'Acme', email: 'ops@acme.test', mw_api_key: 'mw-key' },
    contactEmail: 'buyer@example.com',
    cfg: { from_email: 'hello@acme.test', from_name: 'Acme Bot' },
    subject: 'Hi',
    html: '<p>Hi</p>',
    text: 'Hi'
  });

  assert.equal(payload.mode, 'transactional');
  assert.deepEqual(payload.recipients, ['buyer@example.com']);
  assert.equal(payload.to, undefined);
  assert.equal(payload.fromName, 'Acme Bot');
  assert.equal(payload.fromEmail, 'hello@acme.test');
  assert.equal(payload.mwApiKey, 'mw-key');
  assert.equal(payload.tenantId, 42);
  assert.equal(payload.subject, 'Hi');
  assert.equal(payload.html, '<p>Hi</p>');
  assert.equal(payload.text, 'Hi');
});

test('verify_before_send true → skipVerification false', () => {
  const payload = buildAutomationDispatchPayload({
    dispatchUid: 'uid-2',
    tenant: { id: 1, name: 'T', email: 't@example.com' },
    contactEmail: 'a@b.com',
    cfg: { verify_before_send: true },
    subject: 'S',
    html: '<p>x</p>'
  });
  assert.equal(payload.skipVerification, false);
  assert.equal(payload.verifyBeforeSend, undefined);
});

test('verify_before_send false/absent → skipVerification true', () => {
  const absent = buildAutomationDispatchPayload({
    dispatchUid: 'uid-3',
    tenant: { id: 1, name: 'T', email: 't@example.com' },
    contactEmail: 'a@b.com',
    cfg: {},
    subject: 'S',
    html: '<p>x</p>'
  });
  assert.equal(absent.skipVerification, true);

  const explicit = buildAutomationDispatchPayload({
    dispatchUid: 'uid-4',
    tenant: { id: 1, name: 'T', email: 't@example.com' },
    contactEmail: 'a@b.com',
    cfg: { verify_before_send: false },
    subject: 'S',
    html: '<p>x</p>'
  });
  assert.equal(explicit.skipVerification, true);
});

test('falls back to tenant fromName/fromEmail when cfg omits them', () => {
  const payload = buildAutomationDispatchPayload({
    dispatchUid: 'uid-5',
    tenant: { id: 9, name: 'Tenant Co', email: 'tenant@co.test' },
    contactEmail: 'c@d.com',
    subject: 'S',
    html: '<p>x</p>'
  });
  assert.equal(payload.fromName, 'Tenant Co');
  assert.equal(payload.fromEmail, 'tenant@co.test');
});

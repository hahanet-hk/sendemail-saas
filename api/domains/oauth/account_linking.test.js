import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { decideAttachProvider, decideSocialLogin, normalizeEmail } from './account_linking.js';

describe('decideSocialLogin', () => {
  it('logs in when provider already linked', () => {
    const d = decideSocialLogin({
      existingByProvider: { id: 9 },
      existingByEmail: null,
      emailVerified: false,
    });
    assert.deepEqual(d, { action: 'login_linked', userId: 9 });
  });

  it('blocks unverified social from claiming existing email', () => {
    const d = decideSocialLogin({
      existingByProvider: null,
      existingByEmail: { id: 3 },
      emailVerified: false,
    });
    assert.equal(d.action, 'need_email_ownership');
    assert.equal(d.reason, 'UNVERIFIED_SOCIAL_CANNOT_CLAIM_EXISTING');
  });

  it('links verified social onto existing email account', () => {
    const d = decideSocialLogin({
      existingByProvider: null,
      existingByEmail: { id: 3 },
      emailVerified: true,
    });
    assert.deepEqual(d, { action: 'login_and_link', userId: 3 });
  });

  it('creates user only when email verified', () => {
    assert.equal(
      decideSocialLogin({
        existingByProvider: null,
        existingByEmail: null,
        emailVerified: true,
      }).action,
      'create_and_link'
    );
    assert.equal(
      decideSocialLogin({
        existingByProvider: null,
        existingByEmail: null,
        emailVerified: false,
      }).action,
      'need_email_ownership'
    );
  });
});

describe('decideAttachProvider', () => {
  it('rejects provider owned by another user', () => {
    const d = decideAttachProvider({
      sessionUserId: 1,
      existingByProvider: { user_id: 2 },
      emailMatchesSession: true,
      emailVerified: true,
    });
    assert.deepEqual(d, { action: 'reject', reason: 'PROVIDER_OWNED_BY_OTHER' });
  });

  it('requires verified email match to attach', () => {
    assert.equal(
      decideAttachProvider({
        sessionUserId: 1,
        existingByProvider: null,
        emailMatchesSession: false,
        emailVerified: true,
      }).reason,
      'EMAIL_MISMATCH'
    );
    assert.equal(
      decideAttachProvider({
        sessionUserId: 1,
        existingByProvider: null,
        emailMatchesSession: true,
        emailVerified: false,
      }).action,
      'need_email_ownership'
    );
  });
});

describe('normalizeEmail', () => {
  it('trims and lowercases', () => {
    assert.equal(normalizeEmail('  A@B.Com '), 'a@b.com');
  });
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  validatePasswordChange,
  validateRegisterFields,
  validateForgotEmail,
  validateDisplayName,
  isAccountReturnAllowed,
  MIN_PASSWORD_LENGTH,
} from './account_flow.js';

test('validatePasswordChange requires length, match, and current when hashed', () => {
  assert.equal(validatePasswordChange({
    currentPassword: 'oldpass12',
    newPassword: 'short',
    confirmPassword: 'short',
    hasExistingHash: true,
  }).ok, false);
  assert.equal(validatePasswordChange({
    currentPassword: 'oldpass12',
    newPassword: 'newpass12',
    confirmPassword: 'otherpass',
    hasExistingHash: true,
  }).ok, false);
  assert.equal(validatePasswordChange({
    currentPassword: '',
    newPassword: 'newpass12',
    confirmPassword: 'newpass12',
    hasExistingHash: true,
  }).ok, false);
  assert.equal(validatePasswordChange({
    currentPassword: 'samepass1',
    newPassword: 'samepass1',
    confirmPassword: 'samepass1',
    hasExistingHash: true,
  }).ok, false);
  assert.deepEqual(
    validatePasswordChange({
      currentPassword: 'oldpass12',
      newPassword: 'newpass12',
      confirmPassword: 'newpass12',
      hasExistingHash: true,
    }),
    { ok: true }
  );
  assert.equal(MIN_PASSWORD_LENGTH, 8);
});

test('validateRegisterFields normalizes email', () => {
  const bad = validateRegisterFields({
    email: 'nope',
    password: 'password1',
    confirmPassword: 'password1',
  });
  assert.equal(bad.ok, false);
  const ok = validateRegisterFields({
    email: '  User@Example.COM ',
    password: 'password1',
    confirmPassword: 'password1',
    fullName: 'Ada',
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.email, 'user@example.com');
  assert.equal(ok.fullName, 'Ada');
});

test('validateForgotEmail rejects junk', () => {
  assert.equal(validateForgotEmail('').ok, false);
  assert.equal(validateForgotEmail('a@b.co').ok, true);
});

test('isAccountReturnAllowed mirrors logout origin rules', () => {
  const client = {
    redirect_uris: [
      'http://127.0.0.1:3001/auth/callback',
      'https://checkemail.ai/auth/callback',
    ],
  };
  assert.equal(isAccountReturnAllowed(client, 'https://checkemail.ai/auth/login'), true);
  assert.equal(isAccountReturnAllowed(client, 'https://checkemail.ai/auth/start'), true);
  assert.equal(isAccountReturnAllowed(client, 'https://checkemail.ai/account'), true);
  assert.equal(isAccountReturnAllowed(client, 'https://checkemail.ai/'), true);
  assert.equal(isAccountReturnAllowed(client, 'https://evil.example/auth/login'), false);
  assert.equal(isAccountReturnAllowed(client, 'https://checkemail.ai/auth/login?x=1'), false);
});

test('validateDisplayName caps length', () => {
  assert.equal(validateDisplayName('Ada').ok, true);
  assert.equal(validateDisplayName('Ada').fullName, 'Ada');
  assert.equal(validateDisplayName('x'.repeat(121)).ok, false);
  assert.equal(validateDisplayName('  ').ok, true);
  assert.equal(validateDisplayName('  ').fullName, '');
});

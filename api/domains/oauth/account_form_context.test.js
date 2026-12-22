import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAccountAction,
  accountFormHiddenFieldsHtml,
  readAccountFormParams,
} from './account_form_context.js';
import { changePasswordForm, registerForm, REGISTER_FAILURE_MESSAGE } from './account_pages.js';
import { escapeHtml } from './html.js';

test('buildAccountAction keeps client_id and return_to on query', () => {
  const action = buildAccountAction('/oauth/account/password', {
    clientId: 'checkemail_web',
    returnTo: 'https://checkemail.ai/auth/login',
  });
  assert.equal(
    action,
    '/oauth/account/password?client_id=checkemail_web&return_to=https%3A%2F%2Fcheckemail.ai%2Fauth%2Flogin'
  );
  assert.equal(buildAccountAction('/oauth/forgot', {}), '/oauth/forgot');
});

test('readAccountFormParams prefers query then body (error re-POST)', () => {
  assert.deepEqual(
    readAccountFormParams({
      query: {},
      body: {
        client_id: 'checkemail_web',
        return_to: 'https://checkemail.ai/auth/login',
      },
    }),
    {
      clientId: 'checkemail_web',
      returnToRaw: 'https://checkemail.ai/auth/login',
    }
  );
  // Query wins when both present
  assert.equal(
    readAccountFormParams({
      query: { client_id: 'from-query' },
      body: { client_id: 'from-body' },
    }).clientId,
    'from-query'
  );
});

test('changePasswordForm error re-render preserves client_id in action and hidden', () => {
  const clientId = 'checkemail_web';
  const returnTo = 'https://checkemail.ai/auth/login';
  const action = buildAccountAction('/oauth/account/password', { clientId, returnTo });
  const html = changePasswordForm({
    action,
    clientId,
    returnTo,
    email: 'throwaway@example.test',
    requireEmail: false,
    error: '目前密碼不正確',
  });
  assert.match(html, /action="\/oauth\/account\/password\?client_id=checkemail_web/);
  assert.match(html, /name="client_id" value="checkemail_web"/);
  assert.match(html, /name="return_to" value="https:\/\/checkemail\.ai\/auth\/login"/);
  assert.match(html, /目前密碼不正確/);
  // Simulated second POST body after error re-render still has params
  const second = readAccountFormParams({
    query: {},
    body: { client_id: clientId, return_to: returnTo, current_password: 'x' },
  });
  assert.equal(second.clientId, clientId);
  assert.equal(second.returnToRaw, returnTo);
});

test('accountFormHiddenFieldsHtml omits empty', () => {
  assert.equal(accountFormHiddenFieldsHtml(escapeHtml, {}), '');
  assert.match(
    accountFormHiddenFieldsHtml(escapeHtml, { clientId: 'c1' }),
    /name="client_id" value="c1"/
  );
});

test('registerForm duplicate error copy is non-enumerating', () => {
  assert.match(REGISTER_FAILURE_MESSAGE, /建立帳戶失敗/);
  assert.equal(REGISTER_FAILURE_MESSAGE.includes('已註冊'), false);
  assert.equal(REGISTER_FAILURE_MESSAGE.includes('此 Email'), false);
  const htmlDup = registerForm({
    action: '/oauth/register',
    error: REGISTER_FAILURE_MESSAGE,
  });
  const htmlOther = registerForm({
    action: '/oauth/register',
    error: REGISTER_FAILURE_MESSAGE,
  });
  assert.equal(htmlDup.includes('已註冊'), false);
  assert.equal(htmlDup.includes('此 Email'), false);
  assert.equal(htmlDup.includes(REGISTER_FAILURE_MESSAGE), true);
  assert.equal(htmlOther.includes(REGISTER_FAILURE_MESSAGE), true);
});

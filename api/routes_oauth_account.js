import Redis from 'ioredis';
import express from 'express';
import { hashPassword, verifyPassword, sha256 } from './auth.js';
import { insertSession } from './domains/auth/session.js';
import { registerAccount } from './domains/auth/register.js';
import { issueAuthToken, sendDogfoodEmail } from './lib/dogfood_mailer.js';
import {
  loadActiveClient,
  loadGatewayUser,
  setGatewaySessionCookie,
  isAccountReturnAllowed,
  validatePasswordChange,
  validateRegisterFields,
  validateForgotEmail,
  validateDisplayName,
  verifyClientSecret,
  MIN_PASSWORD_LENGTH,
} from './domains/oauth/index.js';
import { buildAccountAction } from './domains/oauth/account_form_context.js';
import {
  changePasswordForm,
  forgotForm,
  resetForm,
  registerForm,
  accountShell,
  REGISTER_FAILURE_MESSAGE,
} from './domains/oauth/account_pages.js';
import { escapeHtml } from './domains/oauth/html.js';
import { gatewayBrandForRequest, requestIssuer } from './domains/oauth/request_brand.js';

const urlencoded = express.urlencoded({ extended: false });

function parseBasicAuth(req) {
  const h = String(req.headers.authorization || '');
  if (!h.startsWith('Basic ')) return null;
  try {
    const decoded = Buffer.from(h.slice(6), 'base64').toString('utf8');
    const i = decoded.indexOf(':');
    if (i < 0) return null;
    return { client_id: decoded.slice(0, i), client_secret: decoded.slice(i + 1) };
  } catch {
    return null;
  }
}

function clientIp(req) {
  return String(req.headers['x-forwarded-for'] || req.ip || '127.0.0.1')
    .split(',')[0]
    .trim();
}

function queryReturnTo(req) {
  return String(req.query.return_to || req.body?.return_to || '').trim();
}

function queryClientId(req) {
  return String(req.query.client_id || req.body?.client_id || '').trim();
}

/**
 * Resolve optional return_to against OAuth client whitelist (open-redirect safe).
 * Requires both client_id and return_to (from query or body).
 */
async function resolveReturnTo(pool, req) {
  const clientId = queryClientId(req);
  const returnTo = queryReturnTo(req);
  if (!clientId || !returnTo) return { client: null, clientId, returnTo: '' };
  const client = await loadActiveClient(pool, clientId);
  if (!client || !isAccountReturnAllowed(client, returnTo)) {
    return { client, clientId, returnTo: '', invalid: Boolean(returnTo) };
  }
  return { client, clientId, returnTo };
}

function successPage({ title, message, returnTo, look }) {
  const link = returnTo
    ? `<p class="hint"><a href="${escapeHtml(returnTo)}">返回應用程式</a></p>`
    : '';
  return accountShell({
    title,
    brand: look?.brand,
    sub: title,
    body: `<p class="ok" role="status">${escapeHtml(message)}</p>${link}`,
    look,
  });
}

function invalidReturnPage(look) {
  return accountShell({
    title: '參數無效',
    brand: look.brand,
    sub: 'return_to 未白名單',
    body: '<p class="err">return_to 必須與 OAuth redirect 同 origin，且路徑為 /、/auth/login 或 /auth/start。</p>',
    look,
  });
}

/**
 * Account pages on the auth gateway: change password, forgot, reset, register.
 * Front-channel only (browser + ga_session). Passwords → global_auth.users.
 */
export function registerOauthAccountRoutes(app, pool, redisConnection, dispatchQueue) {
  const redis = new Redis({ ...redisConnection, maxRetriesPerRequest: 2, enableOfflineQueue: false });
  redis.on('error', () => {});

  const hit = async (key, max, sec) => {
    try {
      const n = await redis.incr(key);
      if (n === 1) await redis.expire(key, sec);
      return n <= max;
    } catch {
      return false;
    }
  };

  // ——— Change password ———
  app.get('/oauth/account/password', async (req, res) => {
    const { returnTo, clientId, invalid } = await resolveReturnTo(pool, req);
    if (invalid) {
      return res.status(400).type('html').send(
        invalidReturnPage(gatewayBrandForRequest(req))
      );
    }
    const cid = clientId || queryClientId(req);
    const action = buildAccountAction('/oauth/account/password', { clientId: cid, returnTo });
    const user = await loadGatewayUser(pool, req);
    if (user) {
      return res.type('html').send(
        changePasswordForm({
          action,
          clientId: cid,
          email: user.email || '',
          returnTo,
          requireEmail: false,
          look: gatewayBrandForRequest(req),
        })
      );
    }
    return res.type('html').send(
      changePasswordForm({
        action,
        clientId: cid,
        email: '',
        returnTo,
        requireEmail: true,
        look: gatewayBrandForRequest(req),
      })
    );
  });

  app.post('/oauth/account/password', urlencoded, async (req, res) => {
    const cidEarly = queryClientId(req);
    const returnToRawEarly = queryReturnTo(req);
    const actionFor = (clientId, returnTo) =>
      buildAccountAction('/oauth/account/password', { clientId, returnTo });

    const ip = clientIp(req);
    if (!(await hit(`oauth:pwchange:ip:${ip}`, 8, 900))) {
      return res.status(429).type('html').send(
        changePasswordForm({
          action: actionFor(cidEarly, returnToRawEarly),
          clientId: cidEarly,
          returnTo: returnToRawEarly,
          requireEmail: true,
          error: '嘗試次數過多，請稍後再試',
          look: gatewayBrandForRequest(req),
        })
      );
    }

    const { returnTo, clientId, invalid } = await resolveReturnTo(pool, req);
    const cid = clientId || cidEarly;
    if (invalid) {
      return res.status(400).type('html').send(
        invalidReturnPage(gatewayBrandForRequest(req))
      );
    }

    const body = req.body || {};
    const email = String(body.email || '')
      .trim()
      .toLowerCase();
    const currentPassword = String(body.current_password || '');
    const newPassword = String(body.new_password || '');
    const confirmPassword = String(body.confirm_password || '');
    // Keep whitelist-validated returnTo when present; else preserve raw for hidden re-render
    // only if still empty after resolve (no client → cannot validate).
    const returnForForm = returnTo || '';

    const renderErr = async (status, error, opts = {}) => {
      const sessionUser = await loadGatewayUser(pool, req);
      return res.status(status).type('html').send(
        changePasswordForm({
          action: actionFor(cid, returnForForm),
          clientId: cid,
          returnTo: returnForForm,
          email: opts.email ?? '',
          requireEmail: opts.requireEmail ?? !sessionUser,
          error,
          look: gatewayBrandForRequest(req),
        })
      );
    };

    let user = await loadGatewayUser(pool, req);
    if (!user) {
      if (!email) {
        return renderErr(401, '請先登入或提供 Email 與目前密碼', { requireEmail: true });
      }
      const [rows] = await pool.query(
        `SELECT id, uuid, email, password_hash, full_name, status
         FROM global_auth.users WHERE email = ? LIMIT 1`,
        [email]
      );
      if (!rows.length || rows[0].status !== 'active') {
        return renderErr(401, 'Email 或目前密碼錯誤', { email, requireEmail: true });
      }
      user = rows[0];
    }

    if (!(await hit(`oauth:pwchange:user:${user.id}`, 5, 900))) {
      return renderErr(429, '此帳戶嘗試次數過多，請稍後再試', {
        email: user.email || email,
        requireEmail: !(await loadGatewayUser(pool, req)),
      });
    }

    const hasExistingHash = Boolean(user.password_hash);
    const validated = validatePasswordChange({
      currentPassword,
      newPassword,
      confirmPassword,
      hasExistingHash,
    });
    if (!validated.ok) {
      return renderErr(400, validated.error, {
        email: user.email || email,
        requireEmail: !(await loadGatewayUser(pool, req)),
      });
    }

    if (hasExistingHash && !verifyPassword(currentPassword, user.password_hash)) {
      return renderErr(401, '目前密碼不正確', {
        email: user.email || email,
        requireEmail: !(await loadGatewayUser(pool, req)),
      });
    }

    await pool.query('UPDATE global_auth.users SET password_hash=? WHERE id=?', [
      hashPassword(newPassword),
      user.id,
    ]);
    await pool.query('DELETE FROM global_auth.sessions WHERE user_id = ?', [user.id]).catch(() => {});
    const sessionToken = await insertSession(pool, user.id, req);
    setGatewaySessionCookie(res, sessionToken);

    if (returnTo) {
      return res.redirect(302, returnTo);
    }
    return res.type('html').send(
      successPage({
        title: '密碼已更新',
        message: '密碼已更新。其他裝置上的閘道工作階段已失效。',
        returnTo: '',
        look: gatewayBrandForRequest(req),
      })
    );
  });

  // ——— Forgot password ———
  app.get('/oauth/forgot', async (req, res) => {
    const { returnTo, clientId, invalid } = await resolveReturnTo(pool, req);
    if (invalid) {
      return res.status(400).type('html').send(
        invalidReturnPage(gatewayBrandForRequest(req))
      );
    }
    const cid = clientId || queryClientId(req);
    const action = buildAccountAction('/oauth/forgot', { clientId: cid, returnTo });
    return res.type('html').send(forgotForm({ action, clientId: cid, returnTo, look: gatewayBrandForRequest(req) }));
  });

  app.post('/oauth/forgot', urlencoded, async (req, res) => {
    const cidEarly = queryClientId(req);
    const returnToRawEarly = queryReturnTo(req);
    const ip = clientIp(req);
    if (!(await hit(`oauth:forgot:ip:${ip}`, 5, 3600))) {
      return res.status(429).type('html').send(
        forgotForm({
          action: buildAccountAction('/oauth/forgot', {
            clientId: cidEarly,
            returnTo: returnToRawEarly,
          }),
          clientId: cidEarly,
          returnTo: returnToRawEarly,
          error: '嘗試次數過多，請稍後再試',
          look: gatewayBrandForRequest(req),
        })
      );
    }
    const { returnTo, clientId, invalid } = await resolveReturnTo(pool, req);
    const cid = clientId || cidEarly;
    if (invalid) {
      return res.status(400).type('html').send(
        invalidReturnPage(gatewayBrandForRequest(req))
      );
    }
    const action = buildAccountAction('/oauth/forgot', { clientId: cid, returnTo });
    const parsed = validateForgotEmail(req.body?.email);
    if (!parsed.ok) {
      return res
        .status(400)
        .type('html')
        .send(forgotForm({ action, clientId: cid, returnTo, error: parsed.error, look: gatewayBrandForRequest(req) }));
    }

    const [u] = await pool.query(
      'SELECT id, email FROM global_auth.users WHERE email=? AND status="active" LIMIT 1',
      [parsed.email]
    );
    if (u.length) {
      const tok = await issueAuthToken(pool, {
        userId: u[0].id,
        email: u[0].email,
        purpose: 'password_reset',
      });
      const look = gatewayBrandForRequest(req);
      const resetUrl = `${requestIssuer(req)}/oauth/reset?token=${encodeURIComponent(tok)}`;
      await sendDogfoodEmail(pool, dispatchQueue, {
        to: u[0].email,
        subject: look.resetSubject,
        htmlBody: `重設密碼連結（30 分鐘內有效）：<a href="${resetUrl}">${resetUrl}</a>`,
      }).catch(() => {});
    }

    return res.type('html').send(
      forgotForm({
        action,
        clientId: cid,
        returnTo,
        info: '若該 Email 有帳戶，重設連結已寄出。請檢查收件匣。',
        look: gatewayBrandForRequest(req),
      })
    );
  });

  // ——— Reset via token ———
  app.get('/oauth/reset', (req, res) => {
    const token = String(req.query.token || '').trim();
    if (!token) {
      return res.status(400).type('html').send(
        accountShell({
          title: '連結無效',
          brand: gatewayBrandForRequest(req).brand,
          sub: '缺少重設 token',
          body: '<p class="err">請使用郵件中的完整連結。</p>',
          look: gatewayBrandForRequest(req),
        })
      );
    }
    return res.type('html').send(resetForm({ action: '/oauth/reset', token, look: gatewayBrandForRequest(req) }));
  });

  app.post('/oauth/reset', urlencoded, async (req, res) => {
    const ip = clientIp(req);
    if (!(await hit(`oauth:reset:ip:${ip}`, 8, 900))) {
      return res.status(429).type('html').send(
        resetForm({
          action: '/oauth/reset',
          token: String(req.body?.token || ''),
          error: '嘗試次數過多，請稍後再試',
          look: gatewayBrandForRequest(req),
        })
      );
    }
    const token = String(req.body?.token || '').trim();
    const newPassword = String(req.body?.new_password || '');
    const confirmPassword = String(req.body?.confirm_password || '');
    if (!token) {
      return res.status(400).type('html').send(
        accountShell({
          title: '連結無效',
          brand: gatewayBrandForRequest(req).brand,
          sub: '缺少重設 token',
          body: '<p class="err">請使用郵件中的完整連結。</p>',
          look: gatewayBrandForRequest(req),
        })
      );
    }
    if (newPassword.length < MIN_PASSWORD_LENGTH || newPassword !== confirmPassword) {
      return res.status(400).type('html').send(
        resetForm({
          action: '/oauth/reset',
          token,
          error:
            newPassword !== confirmPassword
              ? '兩次輸入的新密碼不一致'
              : `新密碼至少 ${MIN_PASSWORD_LENGTH} 個字元`,
          look: gatewayBrandForRequest(req),
        })
      );
    }
    const [rows] = await pool.query(
      'SELECT * FROM sendemail_saas.auth_verification_tokens WHERE token_hash=? AND purpose="password_reset" AND used_at IS NULL AND expires_at>NOW() LIMIT 1',
      [sha256(token)]
    );
    if (!rows.length) {
      return res.status(400).type('html').send(
        resetForm({
          action: '/oauth/reset',
          token,
          error: '重設連結無效或已過期',
          look: gatewayBrandForRequest(req),
        })
      );
    }
    await pool.query('UPDATE sendemail_saas.auth_verification_tokens SET used_at=NOW() WHERE id=?', [
      rows[0].id,
    ]);
    await pool.query('UPDATE global_auth.users SET password_hash=? WHERE id=?', [
      hashPassword(newPassword),
      rows[0].user_id,
    ]);
    await pool.query('DELETE FROM global_auth.sessions WHERE user_id = ?', [rows[0].user_id]).catch(() => {});
    return res.type('html').send(
      successPage({
        title: '密碼已重設',
        message: '密碼已更新，請回到應用程式重新登入。',
        returnTo: '',
        look: gatewayBrandForRequest(req),
      })
    );
  });

  // ——— Register (global_auth; no portal auth) ———
  app.get('/oauth/register', async (req, res) => {
    const { returnTo, clientId, invalid } = await resolveReturnTo(pool, req);
    if (invalid) {
      return res.status(400).type('html').send(
        invalidReturnPage(gatewayBrandForRequest(req))
      );
    }
    const cid = clientId || queryClientId(req);
    const action = buildAccountAction('/oauth/register', { clientId: cid, returnTo });
    return res.type('html').send(
      registerForm({
        action,
        clientId: cid,
        returnTo,
        requireInvite: Boolean(process.env.BETA_INVITE_CODE),
        look: gatewayBrandForRequest(req),
      })
    );
  });

  app.post('/oauth/register', urlencoded, async (req, res) => {
    const cidEarly = queryClientId(req);
    const returnToRawEarly = queryReturnTo(req);
    const ip = clientIp(req);
    if (!(await hit(`oauth:register:ip:${ip}`, 3, 3600))) {
      return res.status(429).type('html').send(
        registerForm({
          action: buildAccountAction('/oauth/register', {
            clientId: cidEarly,
            returnTo: returnToRawEarly,
          }),
          clientId: cidEarly,
          returnTo: returnToRawEarly,
          error: '嘗試次數過多，請稍後再試',
          look: gatewayBrandForRequest(req),
        })
      );
    }
    const { returnTo, clientId, invalid } = await resolveReturnTo(pool, req);
    const cid = clientId || cidEarly;
    if (invalid) {
      return res.status(400).type('html').send(
        invalidReturnPage(gatewayBrandForRequest(req))
      );
    }
    const action = buildAccountAction('/oauth/register', { clientId: cid, returnTo });
    const requireInvite = Boolean(process.env.BETA_INVITE_CODE);

    const betaCode = process.env.BETA_INVITE_CODE;
    if (betaCode && String(req.body?.invite_code || '').trim() !== betaCode) {
      return res.status(403).type('html').send(
        registerForm({
          action,
          clientId: cid,
          returnTo,
          requireInvite,
          error: '目前為邀請制，請提供有效邀請碼或聯絡管理員。',
          look: gatewayBrandForRequest(req),
        })
      );
    }

    const parsed = validateRegisterFields({
      email: req.body?.email,
      password: req.body?.password,
      confirmPassword: req.body?.confirm_password,
      fullName: req.body?.full_name,
    });
    if (!parsed.ok) {
      return res.status(400).type('html').send(
        registerForm({
          action,
          clientId: cid,
          returnTo,
          requireInvite,
          error: parsed.error,
          look: gatewayBrandForRequest(req),
        })
      );
    }

    try {
      const { sessionToken } = await registerAccount(
        pool,
        { email: parsed.email, password: parsed.password, fullName: parsed.fullName },
        req
      );
      setGatewaySessionCookie(res, sessionToken);
      if (returnTo) {
        return res.redirect(302, returnTo);
      }
      return res.type('html').send(
        successPage({
          title: '帳戶已建立',
          message: '帳戶已建立。請回到 CheckEmail 點「登入現有帳戶」。',
          returnTo: '',
          look: gatewayBrandForRequest(req),
        })
      );
    } catch {
      // Same status + copy for duplicate email and other failures — no account enumeration.
      return res.status(400).type('html').send(
        registerForm({
          action,
          clientId: cid,
          returnTo,
          requireInvite,
          error: REGISTER_FAILURE_MESSAGE,
          look: gatewayBrandForRequest(req),
        })
      );
    }
  });

  /**
   * RP profile write: OAuth client credentials → update global_auth.users.full_name by uuid.
   * Used by checkemail /api/account/profile (no parallel portal auth).
   */
  app.put('/oauth/rp/profile', async (req, res) => {
    const ip = clientIp(req);
    if (!(await hit(`oauth:rpprofile:ip:${ip}`, 30, 900))) {
      return res.status(429).json({ error: 'RATE_LIMITED' });
    }
    const basic = parseBasicAuth(req);
    const clientId = String(basic?.client_id || req.body?.client_id || '').trim();
    const clientSecret = String(basic?.client_secret || req.body?.client_secret || '');
    const client = await loadActiveClient(pool, clientId);
    if (!client || !verifyClientSecret(client, clientSecret)) {
      return res.status(401).json({ error: 'invalid_client' });
    }

    const userUuid = String(req.body?.user_uuid || '').trim();
    const parsed = validateDisplayName(req.body?.full_name);
    if (!userUuid) return res.status(400).json({ error: 'USER_UUID_REQUIRED' });
    if (!parsed.ok) return res.status(400).json({ error: 'INVALID_DISPLAY_NAME', message: parsed.error });

    if (!(await hit(`oauth:rpprofile:user:${userUuid}`, 10, 900))) {
      return res.status(429).json({ error: 'RATE_LIMITED' });
    }

    const [rows] = await pool.query(
      `SELECT id, uuid, email, full_name, status FROM global_auth.users WHERE uuid = ? LIMIT 1`,
      [userUuid]
    );
    if (!rows.length || rows[0].status !== 'active') {
      return res.status(404).json({ error: 'USER_NOT_FOUND' });
    }

    await pool.query('UPDATE global_auth.users SET full_name=? WHERE id=?', [
      parsed.fullName || null,
      rows[0].id,
    ]);
    const [up] = await pool.query(
      'SELECT uuid, email, full_name, status FROM global_auth.users WHERE id=? LIMIT 1',
      [rows[0].id]
    );
    return res.json({ ok: true, user: up[0] });
  });
}

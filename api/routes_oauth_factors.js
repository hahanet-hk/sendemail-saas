import crypto from 'node:crypto';
import express from 'express';
import { insertSession } from './domains/auth/session.js';
import { escapeHtml } from './domains/oauth/html.js';
import { gatewayBrandForRequest, requestIssuer } from './domains/oauth/request_brand.js';
import {
  isRedirectAllowed,
  loadActiveClient,
  setGatewaySessionCookie,
} from './domains/oauth/index.js';
import {
  buildGoogleAuthorizeUrl,
  exchangeGoogleCode,
  mintOauthState,
  readGoogleOidcConfig,
} from './domains/oauth/google_oidc.js';
import { requestLoginOtp, verifyLoginOtp } from './domains/oauth/otp_login.js';
import {
  resolveSocialLogin,
  storeLinkPending,
  completePendingLinkAfterOtp,
} from './domains/oauth/social_login.js';

const urlencoded = express.urlencoded({ extended: false });

/** In-memory OAuth state (short-lived). Production multi-instance → Redis later. */
const googleStates = new Map();

function pruneStates() {
  const now = Date.now();
  for (const [k, v] of googleStates) {
    if (v.exp < now) googleStates.delete(k);
  }
}

function clientIp(req) {
  return String(req.headers['x-forwarded-for'] || req.ip || '')
    .split(',')[0]
    .trim()
    .slice(0, 64);
}

function packAuthorizeQuery(q) {
  const out = new URLSearchParams();
  for (const k of [
    'client_id',
    'redirect_uri',
    'response_type',
    'code_challenge',
    'code_challenge_method',
    'state',
    'scope',
    'prompt',
  ]) {
    if (q[k]) out.set(k, String(q[k]));
  }
  return out.toString();
}

function factorsErrorPage(res, status, title, detail) {
  res.status(status).type('html').send(`<!doctype html>
<html lang="zh-Hant"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title></head>
<body><main><h1>${escapeHtml(title)}</h1><p>${escapeHtml(detail)}</p>
<p><a href="/oauth/authorize">返回登入</a></p></main></body></html>`);
}

function otpPage({ query, error = '', info = '', email = '', look }) {
  const L = look || gatewayBrandForRequest({ headers: {} });
  const qs = packAuthorizeQuery(query);
  const actionStart = `/oauth/otp/start?${qs}`;
  const actionVerify = `/oauth/otp/verify?${qs}`;
  return `<!doctype html>
<html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Email 驗證碼登入</title>
<style>
  body{margin:0;min-height:100vh;font-family:"Segoe UI",system-ui,sans-serif;background:#eef3f8;display:grid;place-items:center;padding:24px}
  main{width:min(420px,100%);background:#fff;border:1px solid ${L.line};border-radius:16px;padding:28px}
  .brand{font-size:1.35rem;font-weight:700;margin:0 0 8px;color:${L.ink}}
  label{display:block;font-size:.82rem;font-weight:600;margin:0 0 6px}
  input{width:100%;padding:11px 12px;border:1px solid ${L.line};border-radius:10px;margin-bottom:14px;box-sizing:border-box}
  button{width:100%;padding:12px;border:0;border-radius:10px;background:${L.accent};color:#fff;font-weight:600;cursor:pointer}
  .err{background:#fdeceb;color:#8a1f1a;padding:10px;border-radius:10px;margin-bottom:12px}
  .ok{background:#e8f6ef;color:#0d5c3d;padding:10px;border-radius:10px;margin-bottom:12px}
  a{color:${L.accent}}
</style></head><body><main>
  <p class="brand">${escapeHtml(L.brand)}</p>
  <h1>Email 驗證碼</h1>
  <p>僅適用已有帳戶。證明信箱擁有權後建立閘道工作階段（不取代密碼登入）。</p>
  ${error ? `<p class="err" role="alert">${escapeHtml(error)}</p>` : ''}
  ${info ? `<p class="ok" role="status">${escapeHtml(info)}</p>` : ''}
  <form method="post" action="${escapeHtml(actionStart)}">
    <label for="email">Email</label>
    <input id="email" name="email" type="email" required value="${escapeHtml(email)}" autocomplete="username">
    <button type="submit">寄送驗證碼</button>
  </form>
  <form method="post" action="${escapeHtml(actionVerify)}" style="margin-top:18px">
    <label for="email2">Email</label>
    <input id="email2" name="email" type="email" required value="${escapeHtml(email)}" autocomplete="username">
    <label for="code">6 位驗證碼</label>
    <input id="code" name="code" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" required autocomplete="one-time-code">
    <button type="submit">驗證並登入</button>
  </form>
  <p style="margin-top:16px"><a href="/oauth/authorize?${escapeHtml(qs)}">返回密碼登入</a></p>
</main></body></html>`;
}

async function finishGatewayLogin(pool, req, res, user, authorizeQuery) {
  const client = await loadActiveClient(pool, authorizeQuery.client_id);
  if (!client || !isRedirectAllowed(client, String(authorizeQuery.redirect_uri || ''))) {
    return factorsErrorPage(res, 400, '授權參數無效', 'client 或 redirect_uri 無效');
  }
  const sessionToken = await insertSession(pool, user.id, req);
  setGatewaySessionCookie(res, sessionToken);

  // Resume authorize by redirecting to authorize endpoint (ga_session now set).
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(authorizeQuery)) {
    if (v != null && v !== '') q.set(k, String(v));
  }
  // Avoid prompt=login loop after factor login
  const prompt = String(q.get('prompt') || '')
    .split(/[+\s]/)
    .filter((p) => p && p !== 'login')
    .join(' ');
  if (prompt) q.set('prompt', prompt);
  else q.delete('prompt');
  return res.redirect(302, `/oauth/authorize?${q.toString()}`);
}

/**
 * Wave E factors on auth.sendemail.ai: Google OIDC + email OTP.
 * Keeps password login; does not replace ga_session.
 */
export function registerOauthFactorRoutes(app, pool, redisConnection, dispatchQueue) {
  const hit = redisConnection
    ? async (key, max, windowSec) => {
        try {
          const n = await redisConnection.incr(key);
          if (n === 1) await redisConnection.expire(key, windowSec);
          return n <= max;
        } catch {
          return true;
        }
      }
    : null;

  app.get('/oauth/google/start', async (req, res) => {
    const cfg = readGoogleOidcConfig(process.env, requestIssuer(req));
    if (!cfg.configured) {
      return factorsErrorPage(
        res,
        503,
        'Google 登入未設定',
        '伺服器缺少 GOOGLE_CLIENT_ID／GOOGLE_CLIENT_SECRET。請改用密碼或 Email 驗證碼。'
      );
    }
    const authorizeQuery = {
      client_id: req.query.client_id,
      redirect_uri: req.query.redirect_uri,
      response_type: req.query.response_type || 'code',
      code_challenge: req.query.code_challenge,
      code_challenge_method: req.query.code_challenge_method || 'S256',
      state: req.query.state || '',
      scope: req.query.scope || '',
      prompt: req.query.prompt || '',
    };
    const client = await loadActiveClient(pool, authorizeQuery.client_id);
    if (!client || !isRedirectAllowed(client, String(authorizeQuery.redirect_uri || ''))) {
      return factorsErrorPage(res, 400, '授權參數無效', 'client 或 redirect_uri 無效');
    }
    pruneStates();
    const state = mintOauthState();
    googleStates.set(state, {
      exp: Date.now() + 10 * 60 * 1000,
      authorizeQuery,
      redirectUri: cfg.redirectUri,
    });
    const url = buildGoogleAuthorizeUrl({
      clientId: cfg.clientId,
      redirectUri: cfg.redirectUri,
      state,
      nonce: crypto.randomBytes(12).toString('hex'),
    });
    return res.redirect(302, url);
  });

  app.get('/oauth/google/callback', async (req, res) => {
    const cfg = readGoogleOidcConfig(process.env, requestIssuer(req));
    if (!cfg.configured) {
      return factorsErrorPage(res, 503, 'Google 登入未設定', '缺少 Google OIDC 密鑰');
    }
    const state = String(req.query.state || '');
    const code = String(req.query.code || '');
    const packed = googleStates.get(state);
    googleStates.delete(state);
    if (!packed || packed.exp < Date.now()) {
      return factorsErrorPage(res, 400, 'State 無效', '請重新從登入頁開始 Google 登入');
    }
    if (!code) {
      return factorsErrorPage(res, 400, '授權取消', 'Google 未回傳 code');
    }
    let profile;
    try {
      profile = await exchangeGoogleCode(code, {
        ...cfg,
        redirectUri: packed.redirectUri || cfg.redirectUri,
      });
      profile.provider = 'google';
    } catch {
      return factorsErrorPage(res, 401, 'Google 驗證失敗', '無法交換 token 或讀取 userinfo');
    }

    try {
      const resolved = await resolveSocialLogin(pool, profile);
      if (resolved.needEmailOwnership) {
        await storeLinkPending(pool, resolved.profile);
        const qs = packAuthorizeQuery(packed.authorizeQuery);
        return res.type('html').send(`<!doctype html>
<html lang="zh-Hant"><head><meta charset="utf-8"><title>需驗證 Email</title></head>
<body><main>
  <h1>需證明信箱擁有權</h1>
  <p>此 Google 帳戶的 Email 尚未驗證，或需 OTP 才能連結既有帳戶（防搶註／pre-account takeover）。</p>
  <p>請用<strong>同一 Email</strong>完成驗證碼；成功後系統會自動連結此 Google 因素並登入（無需再走一次 Google）。</p>
  <p><a href="/oauth/otp/start?${escapeHtml(qs)}&email=${encodeURIComponent(profile.email)}">前往 Email 驗證碼</a></p>
</main></body></html>`);
      }
      return finishGatewayLogin(pool, req, res, resolved.user, packed.authorizeQuery);
    } catch (e) {
      if (e?.code === 'ACCOUNT_DISABLED') {
        return factorsErrorPage(res, 403, '帳號已停用', '此帳戶無法登入');
      }
      return factorsErrorPage(res, 500, '登入失敗', 'Account linking 失敗');
    }
  });

  app.get('/oauth/otp/start', (req, res) => {
    const query = { ...req.query };
    const email = String(req.query.email || '');
    return res.type('html').send(otpPage({ query, email, look: gatewayBrandForRequest(req) }));
  });

  app.post('/oauth/otp/start', urlencoded, async (req, res) => {
    const query = {
      client_id: req.query.client_id || req.body.client_id,
      redirect_uri: req.query.redirect_uri || req.body.redirect_uri,
      response_type: req.query.response_type || req.body.response_type || 'code',
      code_challenge: req.query.code_challenge || req.body.code_challenge,
      code_challenge_method:
        req.query.code_challenge_method || req.body.code_challenge_method || 'S256',
      state: req.query.state || req.body.state || '',
      scope: req.query.scope || req.body.scope || '',
      prompt: req.query.prompt || req.body.prompt || '',
    };
    const email = String(req.body?.email || '');
    const look = gatewayBrandForRequest(req);
    const result = await requestLoginOtp(pool, dispatchQueue, {
      email,
      ipKey: clientIp(req),
      hit,
      subject: look.otpSubject,
    });
    if (!result.ok) {
      return res.status(result.error === 'RATE_LIMITED' ? 429 : 400).type('html').send(
        otpPage({
          query,
          email,
          error:
            result.error === 'RATE_LIMITED'
              ? '嘗試次數過多，請稍後再試'
              : 'Email 無效',
          look,
        })
      );
    }
    return res.type('html').send(
      otpPage({ query, email, info: result.message || '若該 Email 有帳戶，驗證碼已寄出。', look })
    );
  });

  app.post('/oauth/otp/verify', urlencoded, async (req, res) => {
    const query = {
      client_id: req.query.client_id || req.body.client_id,
      redirect_uri: req.query.redirect_uri || req.body.redirect_uri,
      response_type: req.query.response_type || req.body.response_type || 'code',
      code_challenge: req.query.code_challenge || req.body.code_challenge,
      code_challenge_method:
        req.query.code_challenge_method || req.body.code_challenge_method || 'S256',
      state: req.query.state || req.body.state || '',
      scope: req.query.scope || req.body.scope || '',
      prompt: req.query.prompt || req.body.prompt || '',
    };
    const email = String(req.body?.email || '');
    const code = String(req.body?.code || '');
    const verified = await verifyLoginOtp(pool, { email, code });
    if (!verified.ok) {
      return res.status(401).type('html').send(
        otpPage({
          query,
          email,
          look: gatewayBrandForRequest(req),
          error: verified.error === 'ACCOUNT_DISABLED' ? '帳號已停用' : '驗證碼無效或已過期',
        })
      );
    }
    // If Google (or other) left a pending link for this email, attach after ownership proof.
    await completePendingLinkAfterOtp(pool, {
      email,
      userId: verified.user.id,
    }).catch(() => ({ linked: false }));
    return finishGatewayLogin(pool, req, res, verified.user, query);
  });

  /**
   * RP lists linked factors (client credentials). No passwords.
   * GET /oauth/rp/factors?user_uuid=…
   */
  app.get('/oauth/rp/factors', async (req, res) => {
    const basic = req.headers.authorization || '';
    let clientId = '';
    let clientSecret = '';
    if (basic.startsWith('Basic ')) {
      try {
        const decoded = Buffer.from(basic.slice(6), 'base64').toString('utf8');
        const i = decoded.indexOf(':');
        clientId = decoded.slice(0, i);
        clientSecret = decoded.slice(i + 1);
      } catch {
        return res.status(401).json({ error: 'invalid_client' });
      }
    } else {
      clientId = String(req.headers['x-client-id'] || '');
      clientSecret = String(req.headers['x-client-secret'] || '');
    }
    const client = await loadActiveClient(pool, clientId);
    const { verifyClientSecret } = await import('./domains/oauth/clients.js');
    if (!client || !verifyClientSecret(client, clientSecret)) {
      return res.status(401).json({ error: 'invalid_client' });
    }
    const userUuid = String(req.query.user_uuid || '').trim();
    if (!userUuid) return res.status(400).json({ error: 'MISSING_USER_UUID' });
    const [users] = await pool.query(
      'SELECT id, email, email_verified_at FROM global_auth.users WHERE uuid = ? LIMIT 1',
      [userUuid]
    );
    if (!users.length) return res.status(404).json({ error: 'USER_NOT_FOUND' });
    const [links] = await pool.query(
      'SELECT provider, provider_user_id, email, created_at FROM global_auth.oauth_accounts WHERE user_id = ?',
      [users[0].id]
    );
    return res.json({
      ok: true,
      email: users[0].email,
      email_verified: Boolean(users[0].email_verified_at),
      password_login: true,
      factors: links.map((r) => ({
        provider: r.provider,
        provider_user_id: r.provider_user_id,
        email: r.email,
        linked_at: r.created_at,
      })),
    });
  });
}

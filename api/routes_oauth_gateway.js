import crypto from 'node:crypto';
import express from 'express';
import {
  verifyPassword,
  sha256,
  parseCookies,
} from './auth.js';
import { insertSession } from './domains/auth/session.js';
import {
  authIssuer,
  loadActiveClient,
  isRedirectAllowed,
  isPostLogoutRedirectAllowed,
  verifyClientSecret,
  issueAuthorizationCode,
  consumeAuthorizationCode,
} from './domains/oauth/index.js';

const urlencoded = express.urlencoded({ extended: false });

const GA_COOKIE = 'ga_session';
const GA_MAX_AGE = 30 * 86400;

function setGatewaySessionCookie(res, token) {
  res.setHeader(
    'Set-Cookie',
    `${GA_COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${GA_MAX_AGE}`
  );
}

function clearGatewaySessionCookie(res) {
  res.setHeader(
    'Set-Cookie',
    `${GA_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`
  );
}

function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function oauthErrorPage(res, status, title, detail) {
  res.status(status).type('html').send(`<!doctype html>
<html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
  :root { color-scheme: light; --ink:#142033; --muted:#5b6b7c; --bg:#eef3f8; --card:#fff; --accent:#0f6a6a; }
  body{margin:0;min-height:100vh;font-family:"Segoe UI",system-ui,sans-serif;background:radial-gradient(1200px 600px at 10% -10%,#d7e8ef,transparent),linear-gradient(160deg,#eef3f8,#dfe8f1);color:var(--ink);display:grid;place-items:center;padding:24px}
  main{width:min(440px,100%);background:var(--card);border:1px solid #d5deea;border-radius:16px;padding:28px;box-shadow:0 18px 40px rgba(20,32,51,.08)}
  h1{margin:0 0 8px;font-size:1.35rem} p{margin:0;color:var(--muted);line-height:1.5}
</style></head><body><main><h1>${escapeHtml(title)}</h1><p>${escapeHtml(detail)}</p></main></body></html>`);
}

function loginPage({ query, error = '' }) {
  const q = new URLSearchParams();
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
    if (query[k]) q.set(k, String(query[k]));
  }
  const action = `/oauth/login?${q.toString()}`;
  return `<!doctype html>
<html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>SendEmail Auth</title>
<style>
  :root { color-scheme: light; --ink:#142033; --muted:#5b6b7c; --bg:#eef3f8; --card:#fff; --accent:#0f6a6a; --line:#d5deea; }
  *{box-sizing:border-box}
  body{margin:0;min-height:100vh;font-family:"Segoe UI",system-ui,sans-serif;background:
    radial-gradient(900px 500px at 85% 0%,rgba(15,106,106,.18),transparent),
    linear-gradient(165deg,#e8eef5,#f4f7fb 45%,#dde7f0);color:var(--ink);display:grid;place-items:center;padding:24px}
  main{width:min(420px,100%);background:var(--card);border:1px solid var(--line);border-radius:18px;padding:28px;box-shadow:0 22px 48px rgba(20,32,51,.1)}
  .brand{font-size:1.55rem;font-weight:700;letter-spacing:-.02em;margin:0 0 4px}
  .sub{margin:0 0 20px;color:var(--muted);font-size:.95rem;line-height:1.45}
  label{display:block;font-size:.82rem;font-weight:600;margin:0 0 6px}
  input{width:100%;padding:11px 12px;border:1px solid var(--line);border-radius:10px;font:inherit;margin-bottom:14px}
  button{width:100%;padding:12px 14px;border:0;border-radius:10px;background:var(--accent);color:#fff;font:inherit;font-weight:600;cursor:pointer}
  .err{background:#fdeceb;color:#8a1f1a;border:1px solid #f3c4c0;border-radius:10px;padding:10px 12px;margin:0 0 14px;font-size:.9rem}
  .hint{margin:14px 0 0;color:var(--muted);font-size:.8rem}
</style></head><body>
<main>
  <p class="brand">SendEmail Auth</p>
  <p class="sub">登入以授權應用程式存取你的 SendEmail 帳號。</p>
  ${error ? `<p class="err" role="alert">${escapeHtml(error)}</p>` : ''}
  <form method="post" action="${escapeHtml(action)}" autocomplete="on">
    <label for="email">Email</label>
    <input id="email" name="email" type="email" required autocomplete="username">
    <label for="password">密碼</label>
    <input id="password" name="password" type="password" required minlength="8" autocomplete="current-password">
    <button type="submit">登入並授權</button>
  </form>
  <p class="hint">Issuer：${escapeHtml(authIssuer())}</p>
</main>
</body></html>`;
}

/**
 * Resolve gateway session user from ga_session cookie.
 */
async function loadGatewayUser(pool, req) {
  const tok = parseCookies(req)[GA_COOKIE];
  if (!tok) return null;
  const [rows] = await pool.query(
    `SELECT u.id, u.uuid, u.email, u.full_name
     FROM global_auth.sessions s
     JOIN global_auth.users u ON u.id = s.user_id
     WHERE s.token_hash = ? AND s.expires_at > NOW() AND u.status = 'active'
     LIMIT 1`,
    [sha256(tok)]
  );
  return rows[0] || null;
}

function redirectWithCode(res, redirectUri, code, state) {
  const u = new URL(redirectUri);
  u.searchParams.set('code', code);
  if (state) u.searchParams.set('state', state);
  res.redirect(302, u.toString());
}

function parseBasicAuth(req) {
  const h = req.headers.authorization || '';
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

function oauthTokenError(res, status, error, description) {
  return res.status(status).json({ error, error_description: description || error });
}

/**
 * Register OAuth AS routes for auth.sendemail.ai (issuer base).
 * Endpoints: GET /oauth/authorize, POST /oauth/login, POST /oauth/token,
 * GET|POST /oauth/logout, GET /.well-known/openid-configuration
 */
export function registerOauthGatewayRoutes(app, pool, redisConnection) {
  app.get('/.well-known/openid-configuration', (_req, res) => {
    const issuer = authIssuer();
    res.json({
      issuer,
      authorization_endpoint: `${issuer}/oauth/authorize`,
      token_endpoint: `${issuer}/oauth/token`,
      end_session_endpoint: `${issuer}/oauth/logout`,
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['client_secret_basic', 'client_secret_post'],
    });
  });

  app.get('/oauth/authorize', async (req, res) => {
    const clientId = String(req.query.client_id || '').trim();
    const redirectUri = String(req.query.redirect_uri || '').trim();
    const responseType = String(req.query.response_type || '').trim();
    const codeChallenge = String(req.query.code_challenge || '').trim();
    const codeChallengeMethod = String(req.query.code_challenge_method || 'S256').trim();
    const state = req.query.state != null ? String(req.query.state) : '';

    if (responseType !== 'code') {
      return oauthErrorPage(res, 400, '不支援的 response_type', '僅支援 response_type=code');
    }
    if (!codeChallenge || codeChallengeMethod !== 'S256') {
      return oauthErrorPage(res, 400, '需要 PKCE', '請提供 code_challenge 與 code_challenge_method=S256');
    }

    const client = await loadActiveClient(pool, clientId);
    if (!client) {
      return oauthErrorPage(res, 400, '未知的 client', 'client_id 無效或已停用');
    }
    if (!isRedirectAllowed(client, redirectUri)) {
      return oauthErrorPage(res, 400, 'redirect_uri 未白名單', '此 redirect_uri 未登記於 OAuth client');
    }

    // OIDC prompt=login: always show the login form (ignore existing ga_session).
    const prompt = String(req.query.prompt || '')
      .split(/[+\s]/)
      .map((p) => p.trim().toLowerCase())
      .filter(Boolean);
    const forceLogin = prompt.includes('login');

    const user = forceLogin ? null : await loadGatewayUser(pool, req);
    if (!user) {
      if (forceLogin) clearGatewaySessionCookie(res);
      return res.type('html').send(loginPage({ query: req.query }));
    }

    const code = await issueAuthorizationCode(pool, {
      clientId: client.client_id,
      userId: user.id,
      redirectUri,
      codeChallenge,
      codeChallengeMethod: 'S256',
    });
    return redirectWithCode(res, redirectUri, code, state);
  });

  app.post('/oauth/login', urlencoded, async (req, res) => {
    const body = req.body || {};
    const query = {
      client_id: req.query.client_id || body.client_id,
      redirect_uri: req.query.redirect_uri || body.redirect_uri,
      response_type: req.query.response_type || body.response_type || 'code',
      code_challenge: req.query.code_challenge || body.code_challenge,
      code_challenge_method: req.query.code_challenge_method || body.code_challenge_method || 'S256',
      state: req.query.state || body.state || '',
      scope: req.query.scope || body.scope || '',
    };
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');

    const client = await loadActiveClient(pool, query.client_id);
    if (!client || !isRedirectAllowed(client, String(query.redirect_uri || ''))) {
      return oauthErrorPage(res, 400, '授權參數無效', 'client 或 redirect_uri 無效');
    }
    if (String(query.response_type) !== 'code' || String(query.code_challenge_method) !== 'S256' || !query.code_challenge) {
      return oauthErrorPage(res, 400, '授權參數無效', '需要 PKCE S256 與 response_type=code');
    }

    const [rows] = await pool.query(
      `SELECT id, uuid, email, password_hash, full_name, status
       FROM global_auth.users WHERE email = ? LIMIT 1`,
      [email]
    );
    if (!rows.length || !verifyPassword(password, rows[0].password_hash)) {
      return res.status(401).type('html').send(loginPage({ query, error: 'Email 或密碼錯誤' }));
    }
    if (rows[0].status !== 'active') {
      return res.status(403).type('html').send(loginPage({ query, error: '帳號已停用' }));
    }

    const sessionToken = await insertSession(pool, rows[0].id, req);
    setGatewaySessionCookie(res, sessionToken);

    const code = await issueAuthorizationCode(pool, {
      clientId: client.client_id,
      userId: rows[0].id,
      redirectUri: String(query.redirect_uri),
      codeChallenge: String(query.code_challenge),
      codeChallengeMethod: 'S256',
    });
    return redirectWithCode(res, String(query.redirect_uri), code, query.state ? String(query.state) : '');
  });

  app.post('/oauth/token', urlencoded, async (req, res) => {
    const body = req.body || {};
    const basic = parseBasicAuth(req);
    const clientId = String(basic?.client_id || body.client_id || '').trim();
    const clientSecret = String(basic?.client_secret || body.client_secret || '');
    const grantType = String(body.grant_type || '').trim();
    const code = String(body.code || '').trim();
    const redirectUri = String(body.redirect_uri || '').trim();
    const codeVerifier = String(body.code_verifier || '').trim();

    if (grantType !== 'authorization_code') {
      return oauthTokenError(res, 400, 'unsupported_grant_type', 'Only authorization_code is supported');
    }

    const client = await loadActiveClient(pool, clientId);
    if (!client || !verifyClientSecret(client, clientSecret)) {
      return oauthTokenError(res, 401, 'invalid_client', 'Client authentication failed');
    }
    if (!isRedirectAllowed(client, redirectUri)) {
      return oauthTokenError(res, 400, 'invalid_grant', 'redirect_uri mismatch');
    }

    try {
      const { user_id } = await consumeAuthorizationCode(pool, {
        code,
        clientId: client.client_id,
        redirectUri,
        codeVerifier,
      });
      const [users] = await pool.query(
        `SELECT uuid, email, full_name FROM global_auth.users WHERE id = ? AND status = 'active' LIMIT 1`,
        [user_id]
      );
      if (!users.length) {
        return oauthTokenError(res, 400, 'invalid_grant', 'User not found');
      }
      const u = users[0];
      const accessToken = crypto.randomBytes(32).toString('hex');
      // checkemail OpenIdTokenClient reads user_uuid/email/full_name from token JSON body
      return res.json({
        access_token: accessToken,
        token_type: 'Bearer',
        expires_in: 3600,
        user_uuid: u.uuid,
        email: u.email || '',
        full_name: u.full_name || '',
      });
    } catch (e) {
      if (e?.code === 'INVALID_GRANT') {
        return oauthTokenError(res, 400, 'invalid_grant', 'Code, verifier, or redirect invalid');
      }
      throw e;
    }
  });

  async function clearGatewaySession(req, res) {
    const tok = parseCookies(req)[GA_COOKIE];
    if (tok) {
      await pool.query('DELETE FROM global_auth.sessions WHERE token_hash = ?', [sha256(tok)]).catch(() => {});
    }
    clearGatewaySessionCookie(res);
  }

  /**
   * Front-channel logout (browser): clear ga_session then 302 to whitelisted post_logout_redirect_uri.
   * Query: client_id (required), post_logout_redirect_uri (optional but recommended).
   */
  app.get('/oauth/logout', async (req, res) => {
    const clientId = String(req.query.client_id || '').trim();
    const postLogout = String(req.query.post_logout_redirect_uri || '').trim();
    await clearGatewaySession(req, res);

    if (!clientId) {
      return oauthErrorPage(res, 400, '缺少 client_id', 'front-channel logout 需要 client_id');
    }
    const client = await loadActiveClient(pool, clientId);
    if (!client) {
      return oauthErrorPage(res, 400, '未知的 client', 'client_id 無效或已停用');
    }
    if (postLogout) {
      if (!isPostLogoutRedirectAllowed(client, postLogout)) {
        return oauthErrorPage(
          res,
          400,
          'post_logout_redirect_uri 未白名單',
          '僅允許與 OAuth redirect 同 origin 的 / 或 /auth/login'
        );
      }
      return res.redirect(302, postLogout);
    }
    return res.type('html').send(`<!doctype html>
<html lang="zh-Hant"><head><meta charset="utf-8"><title>已登出</title></head>
<body><main><h1>已登出</h1><p>閘道工作階段已清除。</p></main></body></html>`);
  });

  // S2S / JSON logout (does not clear browser cookie unless caller is the browser)
  app.post('/oauth/logout', async (req, res) => {
    await clearGatewaySession(req, res);
    res.json({ ok: true });
  });

  // Keep redisConnection referenced for future rate-limit wiring without unused lint noise
  void redisConnection;
}

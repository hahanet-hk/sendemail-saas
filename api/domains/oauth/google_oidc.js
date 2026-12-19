import crypto from 'node:crypto';
import { authIssuer } from './index.js';

export function readGoogleOidcConfig(env = process.env, issuer = authIssuer()) {
  const clientId = String(env.GOOGLE_CLIENT_ID || '').trim();
  const clientSecret = String(env.GOOGLE_CLIENT_SECRET || '').trim();
  const fallback = `${String(issuer || authIssuer()).replace(/\/$/, '')}/oauth/google/callback`;
  const override = String(env.GOOGLE_OIDC_REDIRECT_URI || '').trim();
  let redirectUri = fallback;
  if (override) {
    try {
      if (new URL(override).origin === new URL(fallback).origin) redirectUri = override;
    } catch {
      redirectUri = fallback;
    }
  }
  return {
    configured: Boolean(clientId && clientSecret),
    clientId,
    clientSecret,
    redirectUri,
  };
}

export function buildGoogleAuthorizeUrl({ clientId, redirectUri, state, nonce }) {
  const u = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  u.searchParams.set('client_id', clientId);
  u.searchParams.set('redirect_uri', redirectUri);
  u.searchParams.set('response_type', 'code');
  u.searchParams.set('scope', 'openid email profile');
  u.searchParams.set('state', state);
  if (nonce) u.searchParams.set('nonce', nonce);
  u.searchParams.set('prompt', 'select_account');
  return u.toString();
}

export function mintOauthState() {
  return crypto.randomBytes(24).toString('hex');
}

/**
 * Exchange authorization code for Google userinfo.
 * @returns {Promise<{ provider_uid: string, email: string, email_verified: boolean, name: string|null }>}
 */
export async function exchangeGoogleCode(code, cfg, fetchImpl = fetch) {
  const tokenRes = await fetchImpl('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      code,
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      redirect_uri: cfg.redirectUri,
      grant_type: 'authorization_code',
    }),
  });
  const tokenJson = await tokenRes.json().catch(() => ({}));
  if (!tokenRes.ok || !tokenJson.access_token) {
    const err = new Error('GOOGLE_TOKEN_EXCHANGE_FAILED');
    err.code = 'GOOGLE_TOKEN_EXCHANGE_FAILED';
    throw err;
  }
  const userRes = await fetchImpl('https://www.googleapis.com/oauth2/v2/userinfo', {
    headers: { Authorization: `Bearer ${tokenJson.access_token}` },
  });
  const user = await userRes.json().catch(() => ({}));
  if (!userRes.ok || !user.id || !user.email) {
    const err = new Error('GOOGLE_USERINFO_FAILED');
    err.code = 'GOOGLE_USERINFO_FAILED';
    throw err;
  }
  return {
    provider_uid: String(user.id),
    email: String(user.email).trim().toLowerCase(),
    email_verified: Boolean(user.verified_email ?? user.email_verified),
    name: user.name ? String(user.name) : null,
  };
}

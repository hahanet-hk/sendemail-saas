import crypto from 'node:crypto';
import { sha256 } from '../../auth.js';
import { verifyS256 } from './pkce.js';

const CODE_TTL_MS = 60_000;

/**
 * Issue a one-time authorization code (60s TTL).
 * @returns {Promise<string>} raw code
 */
export async function issueAuthorizationCode(pool, {
  clientId,
  userId,
  redirectUri,
  codeChallenge,
  codeChallengeMethod = 'S256',
}) {
  if (codeChallengeMethod !== 'S256') {
    const err = new Error('UNSUPPORTED_CODE_CHALLENGE_METHOD');
    err.code = 'UNSUPPORTED_CODE_CHALLENGE_METHOD';
    throw err;
  }
  const raw = crypto.randomBytes(32).toString('base64url');
  await pool.query(
    `INSERT INTO global_auth.oauth_authorization_codes
      (code_hash, client_id, user_id, redirect_uri, code_challenge, code_challenge_method, expires_at)
     VALUES (?, ?, ?, ?, ?, 'S256', ?)`,
    [
      sha256(raw),
      clientId,
      userId,
      redirectUri,
      codeChallenge,
      new Date(Date.now() + CODE_TTL_MS),
    ]
  );
  return raw;
}

/**
 * Consume authorization code with PKCE + client + redirect checks.
 * @returns {Promise<{ user_id: number }>}
 */
export async function consumeAuthorizationCode(pool, {
  code,
  clientId,
  redirectUri,
  codeVerifier,
}) {
  const raw = String(code || '');
  if (!raw) {
    const err = new Error('INVALID_GRANT');
    err.code = 'INVALID_GRANT';
    throw err;
  }
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [rows] = await conn.query(
      `SELECT id, client_id, user_id, redirect_uri, code_challenge, code_challenge_method, expires_at, consumed_at
       FROM global_auth.oauth_authorization_codes
       WHERE code_hash = ?
       LIMIT 1
       FOR UPDATE`,
      [sha256(raw)]
    );
    if (!rows.length) {
      const err = new Error('INVALID_GRANT');
      err.code = 'INVALID_GRANT';
      throw err;
    }
    const row = rows[0];
    if (row.consumed_at) {
      const err = new Error('INVALID_GRANT');
      err.code = 'INVALID_GRANT';
      throw err;
    }
    if (new Date(row.expires_at).getTime() <= Date.now()) {
      const err = new Error('INVALID_GRANT');
      err.code = 'INVALID_GRANT';
      throw err;
    }
    if (row.client_id !== clientId || row.redirect_uri !== redirectUri) {
      const err = new Error('INVALID_GRANT');
      err.code = 'INVALID_GRANT';
      throw err;
    }
    if (row.code_challenge_method !== 'S256' || !verifyS256(codeVerifier, row.code_challenge)) {
      const err = new Error('INVALID_GRANT');
      err.code = 'INVALID_GRANT';
      throw err;
    }
    await conn.query(
      'UPDATE global_auth.oauth_authorization_codes SET consumed_at = NOW() WHERE id = ?',
      [row.id]
    );
    await conn.commit();
    return { user_id: row.user_id };
  } catch (e) {
    await conn.rollback().catch(() => {});
    throw e;
  } finally {
    conn.release();
  }
}

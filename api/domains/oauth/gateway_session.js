import { sha256, parseCookies } from '../../auth.js';

export const GA_COOKIE = 'ga_session';
export const GA_MAX_AGE = 30 * 86400;

export function setGatewaySessionCookie(res, token) {
  res.setHeader(
    'Set-Cookie',
    `${GA_COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${GA_MAX_AGE}`
  );
}

export function clearGatewaySessionCookie(res) {
  res.setHeader(
    'Set-Cookie',
    `${GA_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`
  );
}

/**
 * Resolve gateway session user from ga_session cookie.
 */
export async function loadGatewayUser(pool, req) {
  const tok = parseCookies(req)[GA_COOKIE];
  if (!tok) return null;
  const [rows] = await pool.query(
    `SELECT u.id, u.uuid, u.email, u.full_name, u.password_hash, u.status
     FROM global_auth.sessions s
     JOIN global_auth.users u ON u.id = s.user_id
     WHERE s.token_hash = ? AND s.expires_at > NOW() AND u.status = 'active'
     LIMIT 1`,
    [sha256(tok)]
  );
  return rows[0] || null;
}

export async function clearGatewaySession(pool, req, res) {
  const tok = parseCookies(req)[GA_COOKIE];
  if (tok) {
    await pool.query('DELETE FROM global_auth.sessions WHERE token_hash = ?', [sha256(tok)]).catch(() => {});
  }
  clearGatewaySessionCookie(res);
}

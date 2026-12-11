import crypto from 'node:crypto';
import { sha256, setSessionCookie } from '../../auth.js';

const SESSION_TTL_MS = 30 * 86400000;

/**
 * Insert session row (and touch last_login). Caller may wrap in a transaction.
 * @returns {Promise<string>} raw session token (set cookie after commit when in txn)
 */
export async function insertSession(db, userId, req) {
  const raw = crypto.randomBytes(32).toString('hex');
  await db.query(
    `INSERT INTO global_auth.sessions
      (user_id, token_hash, user_agent, ip_address, expires_at)
     VALUES (?, ?, ?, ?, ?)`,
    [
      userId,
      sha256(raw),
      String(req.headers['user-agent'] || '').slice(0, 250),
      String(req.ip || '').slice(0, 45),
      new Date(Date.now() + SESSION_TTL_MS),
    ]
  );
  await db.query('UPDATE global_auth.users SET last_login_at = NOW() WHERE id = ?', [userId]);
  return raw;
}

/** Session insert + Set-Cookie (non-transactional convenience for login). */
export async function createSession(pool, userId, req, res) {
  const raw = await insertSession(pool, userId, req);
  setSessionCookie(res, raw);
  return raw;
}

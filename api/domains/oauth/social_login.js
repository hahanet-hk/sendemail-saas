import crypto from 'node:crypto';
import { sha256 } from '../../auth.js';
import { decideSocialLogin, normalizeEmail } from './account_linking.js';

export async function findUserByProvider(pool, provider, providerUserId) {
  const [rows] = await pool.query(
    `SELECT u.id, u.uuid, u.email, u.full_name, u.status
     FROM global_auth.oauth_accounts oa
     JOIN global_auth.users u ON u.id = oa.user_id
     WHERE oa.provider = ? AND oa.provider_user_id = ?
     LIMIT 1`,
    [provider, String(providerUserId)]
  );
  return rows[0] || null;
}

export async function findUserByEmail(pool, email) {
  const [rows] = await pool.query(
    `SELECT id, uuid, email, full_name, status, email_verified_at
     FROM global_auth.users WHERE email = ? LIMIT 1`,
    [normalizeEmail(email)]
  );
  return rows[0] || null;
}

export async function linkOauthAccount(pool, { userId, provider, providerUserId, email }) {
  await pool.query(
    `INSERT IGNORE INTO global_auth.oauth_accounts
      (user_id, provider, provider_user_id, email)
     VALUES (?, ?, ?, ?)`,
    [userId, provider, String(providerUserId), normalizeEmail(email)]
  );
}

export async function createUserFromSocial(pool, { email, name, emailVerified }) {
  const uuid = crypto.randomUUID();
  const fullName = name || normalizeEmail(email).split('@')[0];
  const passwordHash = 'social:' + crypto.randomBytes(24).toString('hex');
  const [ins] = await pool.query(
    `INSERT INTO global_auth.users
      (uuid, email, password_hash, full_name, email_verified_at, status)
     VALUES (?, ?, ?, ?, ${emailVerified ? 'NOW()' : 'NULL'}, 'active')`,
    [uuid, normalizeEmail(email), passwordHash, fullName]
  );
  return { id: ins.insertId, uuid, email: normalizeEmail(email), full_name: fullName };
}

/**
 * Apply linking decision for a social profile. May throw with .code.
 */
export async function resolveSocialLogin(pool, profile) {
  const email = normalizeEmail(profile.email);
  if (!email || !email.includes('@')) {
    const err = new Error('INVALID_EMAIL');
    err.code = 'INVALID_EMAIL';
    throw err;
  }
  const provider = String(profile.provider || 'google');
  const providerUserId = String(profile.provider_uid || '');
  if (!providerUserId) {
    const err = new Error('MISSING_PROVIDER_UID');
    err.code = 'MISSING_PROVIDER_UID';
    throw err;
  }

  const existingByProvider = await findUserByProvider(pool, provider, providerUserId);
  const existingByEmail = await findUserByEmail(pool, email);
  const decision = decideSocialLogin({
    existingByProvider,
    existingByEmail,
    emailVerified: Boolean(profile.email_verified),
  });

  if (decision.action === 'login_linked') {
    const user = existingByProvider;
    if (user.status !== 'active') {
      const err = new Error('ACCOUNT_DISABLED');
      err.code = 'ACCOUNT_DISABLED';
      throw err;
    }
    return { user, linked: false, created: false };
  }

  if (decision.action === 'need_email_ownership') {
    return {
      needEmailOwnership: true,
      reason: decision.reason,
      pendingUserId: decision.userId,
      profile: { ...profile, email, provider, provider_uid: providerUserId },
    };
  }

  if (decision.action === 'login_and_link') {
    const user = existingByEmail;
    if (user.status !== 'active') {
      const err = new Error('ACCOUNT_DISABLED');
      err.code = 'ACCOUNT_DISABLED';
      throw err;
    }
    await linkOauthAccount(pool, {
      userId: user.id,
      provider,
      providerUserId,
      email,
    });
    if (!user.email_verified_at && profile.email_verified) {
      await pool.query('UPDATE global_auth.users SET email_verified_at = NOW() WHERE id = ?', [
        user.id,
      ]);
    }
    return { user, linked: true, created: false };
  }

  // create_and_link
  const user = await createUserFromSocial(pool, {
    email,
    name: profile.name,
    emailVerified: true,
  });
  await linkOauthAccount(pool, {
    userId: user.id,
    provider,
    providerUserId,
    email,
  });
  return { user, linked: true, created: true };
}

export async function storeLinkPending(pool, profile, ttlMinutes = 15) {
  const raw = crypto.randomBytes(24).toString('hex');
  await pool.query(
    `INSERT INTO global_auth.oauth_link_pending
      (token_hash, provider, provider_user_id, email, full_name, email_verified, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, DATE_ADD(NOW(), INTERVAL ? MINUTE))`,
    [
      sha256(raw),
      String(profile.provider || 'google'),
      String(profile.provider_uid),
      normalizeEmail(profile.email),
      profile.name || null,
      profile.email_verified ? 1 : 0,
      ttlMinutes,
    ]
  );
  return raw;
}

export async function consumeLinkPending(pool, rawToken) {
  const [rows] = await pool.query(
    `SELECT * FROM global_auth.oauth_link_pending
     WHERE token_hash = ? AND used_at IS NULL AND expires_at > NOW()
     LIMIT 1`,
    [sha256(rawToken)]
  );
  if (!rows.length) return null;
  await pool.query('UPDATE global_auth.oauth_link_pending SET used_at = NOW() WHERE id = ?', [
    rows[0].id,
  ]);
  return rows[0];
}

/**
 * After OTP proves email ownership: consume newest unused pending for that email
 * and link provider → userId (idempotent INSERT IGNORE).
 */
export async function completePendingLinkAfterOtp(pool, { email, userId }) {
  const norm = normalizeEmail(email);
  if (!norm || !userId) return { linked: false };
  const [rows] = await pool.query(
    `SELECT * FROM global_auth.oauth_link_pending
     WHERE email = ? AND used_at IS NULL AND expires_at > NOW()
     ORDER BY id DESC LIMIT 1`,
    [norm]
  );
  if (!rows.length) return { linked: false };
  const pending = rows[0];
  await pool.query('UPDATE global_auth.oauth_link_pending SET used_at = NOW() WHERE id = ?', [
    pending.id,
  ]);
  await linkOauthAccount(pool, {
    userId,
    provider: pending.provider,
    providerUserId: pending.provider_user_id,
    email: norm,
  });
  return {
    linked: true,
    provider: pending.provider,
    provider_user_id: pending.provider_user_id,
  };
}

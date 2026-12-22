import crypto from 'node:crypto';
import { sha256 } from '../../auth.js';
import { sendDogfoodEmail } from '../../lib/dogfood_mailer.js';
import { normalizeEmail } from './account_linking.js';

const OTP_PURPOSE = 'login_otp';
const OTP_TTL_MIN = 10;

export function mintOtpCode() {
  // 6-digit, avoid leading-zero loss by string
  return String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
}

/**
 * Issue OTP for an existing active user. Always returns ok shape (no email enumeration).
 */
export async function requestLoginOtp(pool, dispatchQueue, { email, ipKey, hit, subject }) {
  const norm = normalizeEmail(email);
  if (!norm || !norm.includes('@')) {
    return { ok: false, error: 'INVALID_EMAIL' };
  }
  if (hit && !(await hit(`oauth:otp:ip:${ipKey}`, 5, 3600))) {
    return { ok: false, error: 'RATE_LIMITED' };
  }
  if (hit && !(await hit(`oauth:otp:email:${norm}`, 3, 3600))) {
    return { ok: false, error: 'RATE_LIMITED' };
  }

  const [users] = await pool.query(
    'SELECT id, email FROM global_auth.users WHERE email = ? AND status = "active" LIMIT 1',
    [norm]
  );
  if (users.length) {
    const code = mintOtpCode();
    // Store hashed code as token_hash via issueAuthToken pattern (raw returned = code)
    await pool.query(
      `INSERT INTO sendemail_saas.auth_verification_tokens
        (user_id, tenant_id, email, purpose, token_hash, expires_at)
       VALUES (?, NULL, ?, ?, ?, DATE_ADD(NOW(), INTERVAL ? MINUTE))`,
      [users[0].id, norm, OTP_PURPOSE, sha256(code), OTP_TTL_MIN]
    );
    await sendDogfoodEmail(pool, dispatchQueue, {
      to: users[0].email,
      subject: subject || 'Your SendEmail Auth login code',
      htmlBody: `你的登入驗證碼（${OTP_TTL_MIN} 分鐘內有效）：<strong>${code}</strong>`,
      textBody: `你的登入驗證碼（${OTP_TTL_MIN} 分鐘內有效）：${code}`,
    }).catch(() => {});
  }
  return { ok: true, message: '若該 Email 有帳戶，驗證碼已寄出。' };
}

export async function verifyLoginOtp(pool, { email, code }) {
  const norm = normalizeEmail(email);
  const otp = String(code || '').trim();
  if (!norm || !/^\d{6}$/.test(otp)) {
    return { ok: false, error: 'INVALID_OTP' };
  }
  const [rows] = await pool.query(
    `SELECT * FROM sendemail_saas.auth_verification_tokens
     WHERE email = ? AND purpose = ? AND token_hash = ? AND used_at IS NULL AND expires_at > NOW()
     LIMIT 1`,
    [norm, OTP_PURPOSE, sha256(otp)]
  );
  if (!rows.length) {
    return { ok: false, error: 'INVALID_OTP' };
  }
  await pool.query('UPDATE sendemail_saas.auth_verification_tokens SET used_at = NOW() WHERE id = ?', [
    rows[0].id,
  ]);
  const [users] = await pool.query(
    'SELECT id, uuid, email, full_name, status, email_verified_at FROM global_auth.users WHERE id = ? LIMIT 1',
    [rows[0].user_id]
  );
  if (!users.length || users[0].status !== 'active') {
    return { ok: false, error: 'ACCOUNT_DISABLED' };
  }
  if (!users[0].email_verified_at) {
    await pool
      .query('UPDATE global_auth.users SET email_verified_at = NOW() WHERE id = ?', [users[0].id])
      .catch(() => {});
  }
  return { ok: true, user: users[0] };
}

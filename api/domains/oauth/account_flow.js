/**
 * Account lifecycle helpers for the auth gateway (change / forgot / reset / register).
 * Passwords live only in global_auth.users — front-channel HTML forms, no S2S from RPs.
 */

export const MIN_PASSWORD_LENGTH = 8;

/**
 * Validate change-password fields (current required when a hash exists).
 * @returns {{ ok: true } | { ok: false, error: string }}
 */
export function validatePasswordChange({ currentPassword, newPassword, confirmPassword, hasExistingHash }) {
  const cur = String(currentPassword ?? '');
  const nw = String(newPassword ?? '');
  const cf = String(confirmPassword ?? '');
  if (nw.length < MIN_PASSWORD_LENGTH) {
    return { ok: false, error: `新密碼至少 ${MIN_PASSWORD_LENGTH} 個字元` };
  }
  if (nw !== cf) {
    return { ok: false, error: '兩次輸入的新密碼不一致' };
  }
  if (hasExistingHash && !cur) {
    return { ok: false, error: '請輸入目前密碼' };
  }
  if (cur && cur === nw) {
    return { ok: false, error: '新密碼不可與目前密碼相同' };
  }
  return { ok: true };
}

/**
 * Validate register fields.
 * @returns {{ ok: true, email: string, password: string, fullName: string } | { ok: false, error: string }}
 */
export function validateRegisterFields({ email, password, confirmPassword, fullName }) {
  const em = String(email ?? '')
    .trim()
    .toLowerCase();
  const pw = String(password ?? '');
  const cf = String(confirmPassword ?? '');
  const name = String(fullName ?? '').trim();
  if (!em.includes('@') || em.length > 254) {
    return { ok: false, error: '請輸入有效 Email' };
  }
  if (pw.length < MIN_PASSWORD_LENGTH) {
    return { ok: false, error: `密碼至少 ${MIN_PASSWORD_LENGTH} 個字元` };
  }
  if (pw !== cf) {
    return { ok: false, error: '兩次輸入的密碼不一致' };
  }
  return { ok: true, email: em, password: pw, fullName: name };
}

/**
 * Validate forgot-password email.
 */
export function validateForgotEmail(email) {
  const em = String(email ?? '')
    .trim()
    .toLowerCase();
  if (!em.includes('@') || em.length > 254) {
    return { ok: false, error: '請輸入有效 Email' };
  }
  return { ok: true, email: em };
}

/**
 * Paths allowed for account return_to (same origin discipline as post_logout).
 */
export const ACCOUNT_RETURN_PATHS = new Set(['/', '/auth/login', '/auth/start', '/account']);

/**
 * Validate display-name / full_name for profile updates.
 * @returns {{ ok: true, fullName: string } | { ok: false, error: string }}
 */
export function validateDisplayName(fullName) {
  const name = String(fullName ?? '').trim();
  if (name.length > 120) {
    return { ok: false, error: '顯示名稱最多 120 個字元' };
  }
  return { ok: true, fullName: name };
}

/**
 * Re-export shape: same origin as OAuth redirect, allowed path, no query/hash.
 * @param {{ redirect_uris: string[] }} client
 * @param {string} returnTo
 * @param {Set<string>} [paths]
 */
export function isAccountReturnAllowed(client, returnTo, paths = ACCOUNT_RETURN_PATHS) {
  const raw = String(returnTo || '').trim();
  if (!raw) return false;
  let target;
  try {
    target = new URL(raw);
  } catch {
    return false;
  }
  if (target.search || target.hash) return false;
  if (!paths.has(target.pathname)) return false;
  const origins = new Set();
  for (const r of client.redirect_uris || []) {
    try {
      origins.add(new URL(String(r)).origin);
    } catch {
      /* skip */
    }
  }
  return origins.has(target.origin);
}

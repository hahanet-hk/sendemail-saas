/**
 * Account Linking rules (Wave E) — pure decision helpers.
 * Prevent pre-account takeover: never attach an unverified social identity
 * to an existing password account; never invent a second user for the same email.
 */

export function normalizeEmail(email) {
  return String(email || '')
    .trim()
    .toLowerCase();
}

/**
 * @returns {'login_linked'|'login_and_link'|'create_and_link'|'need_email_ownership'|'reject'}
 */
export function decideSocialLogin({
  existingByProvider,
  existingByEmail,
  emailVerified,
}) {
  if (existingByProvider) {
    return { action: 'login_linked', userId: existingByProvider.id };
  }

  const verified = Boolean(emailVerified);
  if (existingByEmail) {
    if (!verified) {
      return {
        action: 'need_email_ownership',
        reason: 'UNVERIFIED_SOCIAL_CANNOT_CLAIM_EXISTING',
        userId: existingByEmail.id,
      };
    }
    return { action: 'login_and_link', userId: existingByEmail.id };
  }

  if (!verified) {
    return {
      action: 'need_email_ownership',
      reason: 'UNVERIFIED_SOCIAL_CANNOT_CREATE',
      userId: null,
    };
  }

  return { action: 'create_and_link', userId: null };
}

/**
 * Logged-in user linking an additional provider.
 * Reject if provider already belongs to another user.
 */
export function decideAttachProvider({
  sessionUserId,
  existingByProvider,
  emailMatchesSession,
  emailVerified,
}) {
  if (existingByProvider) {
    if (Number(existingByProvider.user_id) === Number(sessionUserId)) {
      return { action: 'already_linked' };
    }
    return { action: 'reject', reason: 'PROVIDER_OWNED_BY_OTHER' };
  }
  if (!emailMatchesSession) {
    return { action: 'reject', reason: 'EMAIL_MISMATCH' };
  }
  if (!emailVerified) {
    return { action: 'need_email_ownership', reason: 'UNVERIFIED_SOCIAL' };
  }
  return { action: 'attach' };
}

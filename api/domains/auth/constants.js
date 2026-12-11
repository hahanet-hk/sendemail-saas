/** Single source of truth for auth / registration quota defaults. */

/** Applied when ensureTenant creates a new workspace (pre-verify patch may lower). */
export const DEFAULT_MONTHLY_QUOTA = 1000;
export const DEFAULT_CREDIT_BALANCE = 1000;

/** Post-register, pre email-verify caps (routes_auth_security). */
export const UNVERIFIED_MONTHLY_QUOTA = 50;
export const UNVERIFIED_CREDIT_BALANCE = 50;

/** Floor applied after email verification unlock. */
export const VERIFIED_UNLOCK_QUOTA = 1000;
export const VERIFIED_UNLOCK_CREDITS = 1000;

export const DEFAULT_API_KEY_SCOPES = Object.freeze([
  'send:transactional',
  'send:campaign',
  'verify:read',
]);

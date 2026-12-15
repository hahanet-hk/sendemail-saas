export { s256Challenge, verifyS256 } from './pkce.js';
export {
  parseRedirectUris,
  loadActiveClient,
  isRedirectAllowed,
  isPostLogoutRedirectAllowed,
  verifyClientSecret,
  mintClientSecret,
} from './clients.js';
export { issueAuthorizationCode, consumeAuthorizationCode } from './codes.js';
export {
  validatePasswordChange,
  validateRegisterFields,
  validateForgotEmail,
  validateDisplayName,
  isAccountReturnAllowed,
  ACCOUNT_RETURN_PATHS,
  MIN_PASSWORD_LENGTH,
} from './account_flow.js';
export {
  buildAccountAction,
  accountFormHiddenFieldsHtml,
  readAccountFormParams,
} from './account_form_context.js';
export {
  GA_COOKIE,
  loadGatewayUser,
  setGatewaySessionCookie,
  clearGatewaySessionCookie,
  clearGatewaySession,
} from './gateway_session.js';

export const AUTH_ISSUER_DEFAULT = 'https://auth.sendemail.ai';

export function authIssuer() {
  return String(process.env.AUTH_ISSUER || AUTH_ISSUER_DEFAULT).replace(/\/$/, '');
}

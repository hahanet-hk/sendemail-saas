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

export const AUTH_ISSUER_DEFAULT = 'https://auth.sendemail.ai';

export function authIssuer() {
  return String(process.env.AUTH_ISSUER || AUTH_ISSUER_DEFAULT).replace(/\/$/, '');
}

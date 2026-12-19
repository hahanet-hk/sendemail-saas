import { authIssuer } from './index.js';

const SENDEMAIL_BRAND = {
  id: 'sendemail',
  brand: 'SendEmail Auth',
  loginTitle: 'SendEmail Auth',
  loginSub: '登入以授權應用程式存取你的 SendEmail 帳號。',
  accent: '#0f6a6a',
  ink: '#142033',
  muted: '#5b6b7c',
  line: '#d5deea',
  pageBg: 'radial-gradient(900px 500px at 85% 0%,rgba(15,106,106,.18),transparent),linear-gradient(165deg,#e8eef5,#f4f7fb 45%,#dde7f0)',
  otpSubject: 'Your SendEmail Auth login code',
  resetSubject: 'Reset your SendEmail.ai password',
  passwordStoreHint: '需驗證目前密碼。變更只寫入 SendEmail 身分庫（global_auth）。',
  forgotSub: '重設 SendEmail／CheckEmail 共用帳戶密碼',
  registerSub: '建立 CheckEmail／SendEmail 共用帳戶',
};

const CHECKEMAIL_BRAND = {
  id: 'checkemail',
  brand: 'Checkemail',
  loginTitle: 'Checkemail',
  loginSub: '登入以繼續使用 Checkemail。',
  accent: '#3a4efd',
  ink: '#101828',
  muted: '#526277',
  line: '#dfe5ff',
  pageBg: 'radial-gradient(900px 500px at 85% 0%,rgba(58,78,253,.16),transparent),linear-gradient(165deg,#f4f6ff,#ffffff 45%,#e8ebff)',
  otpSubject: 'Your Checkemail login code',
  resetSubject: 'Reset your Checkemail password',
  passwordStoreHint: '需驗證目前密碼。變更只寫入共用身分庫（global_auth）。',
  forgotSub: '重設 Checkemail 帳戶密碼',
  registerSub: '建立 Checkemail 帳戶',
};

export function requestHost(req) {
  const raw = String(req?.headers?.['x-forwarded-host'] || req?.headers?.host || '');
  return raw.split(',')[0].trim().split(':')[0].toLowerCase();
}

export function gatewayBrandForRequest(req) {
  const host = requestHost(req);
  if (host === 'auth.checkemail.ai') {
    return { ...CHECKEMAIL_BRAND, issuer: 'https://auth.checkemail.ai' };
  }
  return { ...SENDEMAIL_BRAND, issuer: authIssuer() };
}

export function requestIssuer(req) {
  return gatewayBrandForRequest(req).issuer;
}

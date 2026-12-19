import { escapeHtml as esc } from './html.js';
import { accountFormHiddenFieldsHtml } from './account_form_context.js';

const DEFAULT_LOOK = {
  brand: 'SendEmail Auth',
  accent: '#0f6a6a',
  ink: '#142033',
  muted: '#5b6b7c',
  line: '#d5deea',
  pageBg:
    'radial-gradient(900px 500px at 85% 0%,rgba(15,106,106,.18),transparent),linear-gradient(165deg,#e8eef5,#f4f7fb 45%,#dde7f0)',
  passwordStoreHint: '需驗證目前密碼。變更只寫入 SendEmail 身分庫（global_auth）。',
  forgotSub: '重設 SendEmail／CheckEmail 共用帳戶密碼',
  registerSub: '建立 CheckEmail／SendEmail 共用帳戶',
};

function lookOf(look) {
  return { ...DEFAULT_LOOK, ...(look || {}) };
}

function shellCss(look) {
  const L = lookOf(look);
  return `
  :root { color-scheme: light; --ink:${L.ink}; --muted:${L.muted}; --card:#fff; --accent:${L.accent}; --line:${L.line}; }
  *{box-sizing:border-box}
  body{margin:0;min-height:100vh;font-family:"Segoe UI",system-ui,sans-serif;background:${L.pageBg};color:var(--ink);display:grid;place-items:center;padding:24px}
  main{width:min(420px,100%);background:var(--card);border:1px solid var(--line);border-radius:18px;padding:28px;box-shadow:0 22px 48px rgba(20,32,51,.1)}
  .brand{font-size:1.55rem;font-weight:700;letter-spacing:-.02em;margin:0 0 4px}
  .sub{margin:0 0 20px;color:var(--muted);font-size:.95rem;line-height:1.45}
  label{display:block;font-size:.82rem;font-weight:600;margin:0 0 6px}
  input{width:100%;padding:11px 12px;border:1px solid var(--line);border-radius:10px;font:inherit;margin-bottom:14px}
  button{width:100%;padding:12px 14px;border:0;border-radius:10px;background:var(--accent);color:#fff;font:inherit;font-weight:600;cursor:pointer}
  .err{background:#fdeceb;color:#8a1f1a;border:1px solid #f3c4c0;border-radius:10px;padding:10px 12px;margin:0 0 14px;font-size:.9rem}
  .ok{background:#e8f7ef;color:#166534;border:1px solid #b7e4c7;border-radius:10px;padding:10px 12px;margin:0 0 14px;font-size:.9rem}
  .hint{margin:14px 0 0;color:var(--muted);font-size:.8rem}
  .meta{margin:0 0 14px;font-size:.9rem;color:var(--muted)}
  a{color:var(--accent)}
`;
}

export function accountShell({ title, brand, sub, body, error = '', info = '', look }) {
  const L = lookOf(look);
  return `<!doctype html>
<html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
<style>${shellCss(L)}</style></head><body>
<main>
  <p class="brand">${esc(brand || L.brand)}</p>
  <p class="sub">${esc(sub)}</p>
  ${error ? `<p class="err" role="alert">${esc(error)}</p>` : ''}
  ${info ? `<p class="ok" role="status">${esc(info)}</p>` : ''}
  ${body}
</main>
</body></html>`;
}

export function changePasswordForm({
  action,
  email = '',
  clientId = '',
  returnTo = '',
  requireEmail = false,
  error = '',
  info = '',
  look,
}) {
  const L = lookOf(look);
  const emailBlock = requireEmail
    ? `<label for="email">Email</label>
    <input id="email" name="email" type="email" required autocomplete="username" value="${esc(email)}">`
    : `<p class="meta">帳戶：<strong>${esc(email)}</strong></p>
    <input type="hidden" name="email" value="${esc(email)}">`;
  const body = `
  <form method="post" action="${esc(action)}" autocomplete="on">
    ${accountFormHiddenFieldsHtml(esc, { clientId, returnTo })}
    ${emailBlock}
    <label for="current_password">目前密碼</label>
    <input id="current_password" name="current_password" type="password" required minlength="8" autocomplete="current-password">
    <label for="new_password">新密碼</label>
    <input id="new_password" name="new_password" type="password" required minlength="8" autocomplete="new-password">
    <label for="confirm_password">確認新密碼</label>
    <input id="confirm_password" name="confirm_password" type="password" required minlength="8" autocomplete="new-password">
    <button type="submit">更新密碼</button>
  </form>
  <p class="hint">${esc(L.passwordStoreHint)}</p>`;
  return accountShell({
    title: '變更密碼',
    brand: L.brand,
    sub: '安全變更帳戶密碼',
    body,
    error,
    info,
    look: L,
  });
}

export function forgotForm({ action, clientId = '', returnTo = '', error = '', info = '', look }) {
  const L = lookOf(look);
  const body = `
  <form method="post" action="${esc(action)}" autocomplete="on">
    ${accountFormHiddenFieldsHtml(esc, { clientId, returnTo })}
    <label for="email">Email</label>
    <input id="email" name="email" type="email" required autocomplete="username">
    <button type="submit">寄送重設連結</button>
  </form>
  <p class="hint">若該 Email 有帳戶，我們會寄出重設連結（不會洩漏帳戶是否存在）。</p>`;
  return accountShell({
    title: '忘記密碼',
    brand: L.brand,
    sub: L.forgotSub,
    body,
    error,
    info,
    look: L,
  });
}

export function resetForm({ action, token, error = '', info = '', look }) {
  const L = lookOf(look);
  const body = `
  <form method="post" action="${esc(action)}" autocomplete="on">
    <input type="hidden" name="token" value="${esc(token)}">
    <label for="new_password">新密碼</label>
    <input id="new_password" name="new_password" type="password" required minlength="8" autocomplete="new-password">
    <label for="confirm_password">確認新密碼</label>
    <input id="confirm_password" name="confirm_password" type="password" required minlength="8" autocomplete="new-password">
    <button type="submit">設定新密碼</button>
  </form>`;
  return accountShell({
    title: '重設密碼',
    brand: L.brand,
    sub: '用郵件連結設定新密碼',
    body,
    error,
    info,
    look: L,
  });
}

/** User-visible copy for any register failure after validation (no email existence leak). */
export const REGISTER_FAILURE_MESSAGE = '建立帳戶失敗，請稍後再試或改用登入。';

export function registerForm({
  action,
  clientId = '',
  returnTo = '',
  error = '',
  info = '',
  requireInvite = false,
  look,
}) {
  const L = lookOf(look);
  const inviteBlock = requireInvite
    ? `<label for="invite_code">邀請碼</label>
    <input id="invite_code" name="invite_code" type="text" required autocomplete="off">`
    : `<label for="invite_code">邀請碼（若系統要求）</label>
    <input id="invite_code" name="invite_code" type="text" autocomplete="off">`;
  const body = `
  <form method="post" action="${esc(action)}" autocomplete="on">
    ${accountFormHiddenFieldsHtml(esc, { clientId, returnTo })}
    <label for="email">Email</label>
    <input id="email" name="email" type="email" required autocomplete="username">
    <label for="full_name">顯示名稱（可選）</label>
    <input id="full_name" name="full_name" type="text" autocomplete="name">
    ${inviteBlock}
    <label for="password">密碼</label>
    <input id="password" name="password" type="password" required minlength="8" autocomplete="new-password">
    <label for="confirm_password">確認密碼</label>
    <input id="confirm_password" name="confirm_password" type="password" required minlength="8" autocomplete="new-password">
    <button type="submit">建立帳戶</button>
  </form>
  <p class="hint">建立後請回到 CheckEmail 用「登入現有帳戶」進入系統。密碼存於同一身分庫。</p>`;
  return accountShell({
    title: '建立帳戶',
    brand: L.brand,
    sub: L.registerSub,
    body,
    error,
    info,
    look: L,
  });
}

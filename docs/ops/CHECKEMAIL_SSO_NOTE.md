# Checkemail ↔ auth.checkemail.ai（SSO 設定摘記）

給 checkemail 維運／開發：產品登入走 SendEmail 中央閘道，**不要**再指向 Auth0。

## 必要環境變數（只寫 `.env`，不進 git）

| 鍵 | 說明 |
|----|------|
| `SSO_AUTH_URL` | Issuer 基底，正式 `https://auth.checkemail.ai`（無 path）。舊網址 `https://auth.sendemail.ai` 仍可由閘道服務 |
| `SSO_CLIENT_ID` | 閘道登記值，預設／建議 `checkemail_web` |
| `SSO_CLIENT_SECRET` | 閘道簽發；從 sendemail `ops/secrets/checkemail-oauth-client.env` 複製 |
| `SSO_REDIRECT_URI` | 本機 `http://127.0.0.1:3001/auth/callback`；正式 `https://checkemail.ai/auth/callback` |
| `SSO_SESSION_SECRET` | Checkemail 自己的 session HMAC，長隨機 |
| `SSO_FIXTURE_USER_UUID` | 正式／聯調閘道時必須為空 |

程式會拼 `{SSO_AUTH_URL}/oauth/authorize`、`/oauth/token`，並要求 token 回傳 `user_uuid`。  
登出走瀏覽器 front-channel：checkemail `/auth/logout` 清 `ce_session` 後 302 到  
`{SSO_AUTH_URL}/oauth/logout?client_id=…&post_logout_redirect_uri=<同 origin 的 /auth/login>`（閘道清 `ga_session`）。

## compose 注入

`compose.yaml` → `web.environment` 需明確列出 `SSO_AUTH_URL`、`SSO_CLIENT_ID`、`SSO_CLIENT_SECRET`、`SSO_REDIRECT_URI`、`SSO_SESSION_SECRET`（以及空的 `SSO_FIXTURE_USER_UUID` 若要覆寫）。只改 host `.env` 但未注入時，容器內仍為 absent。

改完：`docker compose up -d --force-recreate web`（勿 `down -v`）。

## 白名單

閘道 client 必須同時含兩個 redirect。若 authorize 頁顯示「redirect_uri 未白名單」，在 sendemail 重跑 seed 或更新 `global_auth.oauth_clients.redirect_uris`。

閘道維運全文：sendemail-saas `docs/ops/AUTH_GATEWAY.md`。

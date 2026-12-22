# OAuth 閘道（維運）

Issuer 基底（**不要**在 `SSO_AUTH_URL` 加 `/oauth/authorize`）：

- Checkemail 正式登入：`https://auth.checkemail.ai`（Host 決定品牌與 issuer）
- 相容舊網址：`https://auth.sendemail.ai`

Checkemail 會自行拼：

- `{SSO_AUTH_URL}/oauth/authorize`
- `{SSO_AUTH_URL}/oauth/token`
- `{SSO_AUTH_URL}/oauth/logout?client_id=…&post_logout_redirect_uri=…`（瀏覽器 front-channel 登出）

Token JSON 必須含：`user_uuid`、`email`、`full_name`（另含標準 `access_token` / `token_type` / `expires_in`）。授權碼 60 秒、PKCE **S256** 必填。

## 元件

| 項目 | 位置 |
|------|------|
| 路由 | `api/routes_oauth_gateway.js`（`GET /oauth/authorize`、`POST /oauth/login`、`POST /oauth/token`、`GET|POST /oauth/logout`） |
| 帳戶頁 | `api/routes_oauth_account.js`（`GET|POST /oauth/account/password`、`/oauth/forgot`、`/oauth/reset`、`/oauth/register`；密碼寫 `global_auth`；`return_to` 白名單） |
| Domain | `api/domains/oauth/` |
| 表 | `global_auth.oauth_clients`、`global_auth.oauth_authorization_codes` |
| Migration | `api/sql/global_auth_oauth_gateway.sql` |
| Seed | `api/scripts/seed_oauth_client_checkemail.mjs` |
| Nginx 參考 | `ops/nginx/auth.sendemail.ai.conf`、`ops/nginx/auth.checkemail.ai.conf` |
| 密鑰檔（不進 git） | `ops/secrets/checkemail-oauth-client.env` |

身分仍用 `global_auth.users` / `sessions`。閘道 cookie 名：`ga_session`（host-only，掛在來訪的 auth 網域）。`auth.checkemail.ai` 顯示 Checkemail 品牌；`auth.sendemail.ai` 維持 SendEmail Auth。

## 建立／更新 checkemail client

在能連 MariaDB 的環境（本機 `DB_HOST=127.0.0.1` `DB_PORT=3307`，或容器內 `global-mariadb:3306`）：

```bash
# 首次：建表 + 建 client + 寫 secret 檔
node api/scripts/seed_oauth_client_checkemail.mjs

# 之後只補白名單／或輪替密鑰
node api/scripts/seed_oauth_client_checkemail.mjs --rotate-secret
```

預設 `client_id`：`checkemail_web`  
白名單 redirect（兩者都要）：

- `http://127.0.0.1:3001/auth/callback`
- `https://checkemail.ai/auth/callback`

密鑰只寫入 `ops/secrets/checkemail-oauth-client.env`，**禁止** commit、禁止貼進聊天。

查白名單（無 secret）：

```sql
SELECT client_id, redirect_uris, status
FROM global_auth.oauth_clients
WHERE client_id = 'checkemail_web';
```

## DNS + Nginx + TLS（VPS）

Checkemail 正式網域：

1. **Cloudflare DNS**（`checkemail.ai` zone）：`auth` A → `201.18.217.101`，建議 Proxied。
2. CloudPanel 反代 `auth.checkemail.ai` → `http://127.0.0.1:8096`，再簽 Let’s Encrypt。
3. 閘道依 `Host`／`X-Forwarded-Host` 切換 issuer 與品牌；未知 Host 回落 `AUTH_ISSUER`（預設 `https://auth.sendemail.ai`）。

舊 SendEmail 網域（保留相容）：

1. **Cloudflare DNS**（`sendemail.ai` zone）：新增 `auth`  
   - 類型 A → Origin `201.18.217.101`（或與 `www`/`app` 相同代理策略）  
   - 建議 Proxied（橙雲），與既有站一致
2. **CloudPanel 反代站**（推薦）：

```bash
clpctl site:add:reverse-proxy \
  --domainName=auth.sendemail.ai \
  --reverseProxyUrl='http://127.0.0.1:8096' \
  --siteUser=sendemail-auth \
  --siteUserPassword='<strong-random>'

clpctl lets-encrypt:install:certificate --domainName=auth.sendemail.ai
```

3. 或手動套用 `ops/nginx/auth.sendemail.ai.conf` 後 `nginx -t && systemctl reload nginx`，再簽憑證。  
4. 部署 API：`cd /home/docker-apps/sendemail-saas && git pull --ff-only && docker compose up -d --build sendemail-api`（**禁止** `docker compose down -v`）。  
5. 在 VPS 對同一 MariaDB 跑 seed（若本機已 seed 且 DB 共用則免；本機與 VPS 若不同庫需各跑一次或只在 VPS 跑）。

環境變數（API，可選）：`AUTH_ISSUER=https://auth.sendemail.ai`（預設即此值）。

## checkemail 側 env（不進 git）

寫入 `checkemail-docker/.env`（本機與 VPS）：

| 鍵 | 本機 | VPS／正式 |
|----|------|-----------|
| `SSO_AUTH_URL` | `https://auth.checkemail.ai` | 同左 |
| `SSO_CLIENT_ID` | `checkemail_web` | 同左 |
| `SSO_CLIENT_SECRET` | 來自 `ops/secrets/...` | 同左 |
| `SSO_REDIRECT_URI` | `http://127.0.0.1:3001/auth/callback` | `https://checkemail.ai/auth/callback` |
| `SSO_SESSION_SECRET` | 長隨機（可沿用既有） | 長隨機 |
| `SSO_FIXTURE_USER_UUID` | 空 | 空 |

`compose.yaml` 的 `web.environment` 必須注入上列 `SSO_*`（見 checkemail 倉庫），否則容器讀不到 host `.env` 裡未列出的鍵。改完後：

```bash
cd /home/checkemail/checkemail-docker   # 或本機對應路徑
docker compose up -d --force-recreate web
```

詳細 checkemail 註記：`docs/ops/CHECKEMAIL_SSO_NOTE.md`。

## 煙測

```bash
# discovery
curl -sS https://auth.checkemail.ai/.well-known/openid-configuration
curl -sS https://auth.sendemail.ai/.well-known/openid-configuration

# authorize（未登入應回 HTML 登入頁；錯誤 redirect 應「未白名單」）
curl -sS -o /dev/null -w '%{http_code}' \
  'https://auth.checkemail.ai/oauth/authorize?client_id=checkemail_web&redirect_uri=https://checkemail.ai/auth/callback&response_type=code&code_challenge=E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM&code_challenge_method=S256'
```

瀏覽器：checkemail `/auth/login` → `/auth/start` 應 302 到 `https://auth.checkemail.ai/oauth/authorize?...`。

## Wave E — Auth factors（Google OIDC＋Email OTP）

**決策：** 不引入 Auth0。在既有 `global_auth` 閘道上直連 Google OIDC＋輕量 Email OTP；**保留密碼登入**；**不置換** `ga_session`／`ce_session`。

| 路徑 | 說明 |
|------|------|
| `GET /oauth/google/start` | 帶齊 authorize query → Google |
| `GET /oauth/google/callback` | 交換 code → Account Linking → 設 `ga_session` → 回 `/oauth/authorize` |
| `GET\|POST /oauth/otp/start` | 對**既有** active 用戶寄 6 位碼（不枚舉） |
| `POST /oauth/otp/verify` | 驗證碼 → `ga_session` → 回 authorize |
| `GET /oauth/rp/factors` | RP client credentials 查已連結 provider |

DDL：`api/sql/global_auth_wave_e_factors.sql`（`oauth_accounts`／`oauth_link_pending`）。

環境（API `.env`，勿入 Git）：

- `GOOGLE_CLIENT_ID`／`GOOGLE_CLIENT_SECRET`
- 可選 `GOOGLE_OIDC_REDIRECT_URI`（預設 `{AUTH_ISSUER}/oauth/google/callback`）

Google 控制台 redirect 須含：`https://auth.checkemail.ai/oauth/google/callback` 與 `https://auth.sendemail.ai/oauth/google/callback`。Google 回跳依來訪 Host 組合。
缺密鑰時 Google 入口回 **503**；OTP／密碼仍可用。

### Account Linking（防搶註）

1. `provider+provider_user_id` 已連結 → 直接登入該用戶。  
2. Email 已有帳戶：**僅**當 social `email_verified` 才連結並登入；否則寫入 `oauth_link_pending` 並要求 OTP。  
3. Email 尚無帳戶：**僅** verified social 可建戶並連結。  
4. 禁止未驗證 social 併入既有密碼戶（pre-account takeover）。  
5. OTP 驗證成功後：若該 Email 有未過期 pending → `consume`＋`linkOauthAccount`（同一 session 完成連結，不必再走 Google）。

### 三層 front-channel 登出

| 層 | Cookie／狀態 | 清除方式 |
|----|--------------|----------|
| 1 Product | `ce_session`（checkemail） | `GET /auth/logout` 先清 |
| 2 Gateway | `ga_session`（auth.sendemail.ai） | 302 → `GET /oauth/logout?client_id&post_logout_redirect_uri` |
| 3 IdP（Google） | Google 瀏覽器 session | **本波不強制** RP-initiated Google logout；下次「使用 Google」仍可能略過帳密（可接受） |

密碼變更／停用仍刪 `global_auth.sessions`（既有行為）。

# SendEmail.ai SaaS — 系統架構基準與 AI / 工程師開發規範 (v4.2.x post-audit)

> **強制規則：** 任何 AI 代理或開發人員在修改程式碼、執行資料庫遷移或新增微服務前，**必須先閱讀本文件與 `docs/ROADMAP_V4_2_PRODUCTION.md`**，嚴格遵守既有技術棧與資料表約定，禁止擅自變更模組規範或重寫核心架構。  
> Phase 0–5 安全／Domain 重構後，長期開發與 AI 強制規範以本文件為準；細節 API 契約見 `docs/API_REFERENCE.md`。

---

## 1. 伺服器與容器拓撲（Docker Compose）
專案根目錄：`/home/docker-apps/sendemail-saas`

| 容器名稱 | 內部 / 綁定埠號 | 職責說明 |
| :--- | :--- | :--- |
| `sendemail-web` | `127.0.0.1:8095 -> 8095` | Next.js 前端應用（`web/`，容器內監聽 **8095** 非 3000）；`www` 官網 + `app` 控制台。官網內容讀獨立 Directus |
| `sendemail-api` | `127.0.0.1:8096 -> 8096` | Express REST API 服務（`api/`） |
| `sendemail-worker` | 無對外埠號 | BullMQ 背景佇列與排程處理器（`worker/`） |
| `smtp-bounce-receiver` | 容器內網（優先 `2525`） | SMTP bounce 接收 → 呼叫 API ingest（`smtp-bounce/`） |
| `sendemail-rspamd` | `11332-11334/tcp` | 郵件垃圾評分與 DKIM/ARC 檢測引擎（`rspamd/`） |
| `global-directus` | `127.0.0.1:8055 -> 8055` | **獨立** Directus CMS（目錄 `/home/docker-apps/directus`，**不在** sendemail-saas compose）。內網 `http://global-directus:8055`。DB `directus_sendemail`。Docker 埠僅綁 `127.0.0.1:8055`，禁止改成 `0.0.0.0`。管理介面經既有 Nginx 反向代理 `https://admin.sendemail.ai` |
| `global-mariadb` | `127.0.0.1:3307 -> 3306` | 共用外部 MariaDB（內網直連 `global-mariadb:3306`） |
| `global-redis` | `127.0.0.1:6380 -> 6379` | 共用外部 Redis（內網直連 `global-redis:6379`，**隔離 DB 14**，`noeviction`） |

### 維運與資料庫標準指令
- **重建應用服務（標準清單）：**  
  `cd /home/docker-apps/sendemail-saas && docker compose up -d --build sendemail-web sendemail-api sendemail-worker smtp-bounce-receiver`  
  **嚴禁**執行 `docker compose down -v`（會刪 volume／資料）。**不要**把 `global-directus` 加進 sendemail-saas 重建清單；Directus 在 `/home/docker-apps/directus` 獨立維運。
- **僅重建單一服務時：** 同上指令改為目標服務名（例如只 `--build sendemail-api`）；仍禁止 `down -v`。
- **執行 MariaDB SQL：**  
  `ROOT_PW=$(docker exec global-mariadb printenv MYSQL_ROOT_PASSWORD) && docker exec -i global-mariadb mysql -u root -p"$ROOT_PW" sendemail_saas`  
  Directus 庫為 `directus_sendemail`。內容模型變更走 Directus API／`directus/bootstrap.mjs`，不要從 sendemail-saas 改 Directus 伺服器密鑰。
- **Port 25 避讓原則：** 宿主機 Port 25 可能已有 Postfix；`smtp-bounce-receiver` 優先監聽容器內網 Port `2525` 並透過 Postfix transport 轉發，避免埠號衝突。

---

## 2. 資料庫與認證架構約定
1. **核心資料庫分離：**
   - `sendemail_saas`：業務主庫（租戶、寄信、計費、bounce 等）。舊表 `system_settings` / `cms_locales` / `cms_pages_i18n` / `supported_currencies` **保留至後續清理，禁止 DROP**；公開讀路徑不再依賴這些表。
   - `directus_sendemail`：獨立 Directus 內部管理庫（同 MariaDB 主機）。行銷 CMS、顯示幣別 `supported_currencies`、非機密 `ops_settings`、以及 SuperAdmin 營運投影 `saas_*` 都在這裡。**禁止** Directus DB user 取得 `sendemail_saas` 權限；**禁止** Directus 直寫租戶／計費表；**禁止**存放 secrets。業務寫入只走 `sendemail-api`。`app.sendemail.ai` 仍是客戶控制台。
   - `global_auth`：跨站統一帳號與 Session 庫（`global_auth.users`、`global_auth.sessions`、`global_auth.oauth_accounts`）。
2. **`global_auth` 硬性欄位約束（防踩坑）：**
   - `global_auth.users` 寫入時**必須包含 `uuid`（`crypto.randomUUID()`）**與 `full_name`（無 `display_name` 欄位）。
   - `global_auth.sessions` 欄位為 `(user_id, token_hash, expires_at)`。
3. **認證機制（`api/server.js` → `authenticateTenant`）：**
   - **主路徑 — hashed API Key：** `Authorization: Bearer <key>`，比對 `sendemail_saas.api_keys.key_hash`（SHA-256）。
   - **控制台 Session：** Cookie `se_session`，比對 `global_auth.sessions.token_hash`，並自動綁定 `tenants` 紀錄。
   - **舊路徑（預設關閉）：** 明文 `tenants.api_token` 僅在 `ALLOW_LEGACY_API_TOKEN=1` 時允許；新開發與遷移須以 hashed `api_keys` 為準。
4. **SuperAdmin 權限判定：**
   - 控制台 SuperAdmin 營運已改到 Directus Administrator。`SUPERADMIN_EMAILS` **維持空白**；舊 `/api/v1/superadmin/*` 暫留並標 deprecated。
   - 舊路徑仍**僅**環境變數 `SUPERADMIN_EMAILS`（逗號分隔 email allow-list）；實作於 `api/domains/billing` 的 `isSuperAdmin`，路由層委派呼叫。
   - **禁止**以「最小 `users.id`／首位創始用戶」自動升超管。
   - 系統管線旁路：`x-admin-secret` 對照 `SAAS_ADMIN_SECRET` 仍可用於 CMS／內部管理路徑（與 email allow-list 並存，非互斥）。Directus 營運內部端點使用獨立 `DIRECTUS_OPS_SECRET`，**禁止**重用 `SAAS_ADMIN_SECRET`。
5. **SuperAdmin 稽核日誌表（`superadmin_audit_logs`）：**
   - 嚴格使用既有欄位：`(actor_email, target_tenant_id, action, details, created_at)`。

---

## 3. 後端程式規範與既有核心路由（`api/`）
- **模組系統：** **純 ES Modules（`"type": "module"`）**，所有檔案必須使用 `import ... from './xxx.js'`（副檔名 `.js` 不可省略），**嚴禁使用 CommonJS `require()`**。
- **已安裝依賴：** `express`、`mysql2`（`mysql2/promise`）、`bullmq`、`ioredis`（優先使用 Node.js 內建 `node:crypto`、`node:fs` 與原生 `fetch`）。
- **路由註冊模式：** 統一於 `api/server.js` 匯入 `registerXxxRoutes(app, pool, authenticateTenant, ...)` 並掛載；Route 應變薄，核心不變式放在 `api/domains/`。
- **既有核心驗證路由（抽樣）：** `GET /api/health`、`GET /api/v1/domains`、`GET /api/v1/bounces`、`GET /api/v1/automations`、`GET /api/v1/billing/plans`。舊 `GET /api/v1/superadmin/overview` 暫留且 deprecated。Directus 營運內部路徑：`/api/v1/internal/directus-ops/*`（公網 Nginx 必須拒絕）。
- **OAuth 閘道（Checkemail 登入）：** `GET /oauth/authorize`、`POST /oauth/token`、`GET /.well-known/openid-configuration` 由 `sendemail-api` 提供。`auth.checkemail.ai` 依 Host 顯示 Checkemail 品牌；`auth.sendemail.ai` 維持相容。細節見 `docs/ops/AUTH_GATEWAY.md`。

### 3.1 模組邊界（`api/domains`）

現有 Domain 套件（Phase 0–5 後）：

| Domain | 職責（摘要） |
| :--- | :--- |
| `auth` | 註冊、session、ensureTenant、認證相關常數 |
| `oauth` | Checkemail／SendEmail 授權閘道、PKCE、帳戶頁、Google OIDC／OTP |
| `billing` | 方案／加購、fulfill、quota、`isSuperAdmin`、Directus ops 指令／投影 |
| `dispatch` | 寄信入隊、冪等、schema 確保 |
| `reputation` | bounce／complaint ingest、熔斷（`CIRCUIT_*`）、tracking dedup、spam-learn 閘 |
| `webhooks` | 出站投遞、ingest 冪等、secret 遮罩 |
| `security` | 通道／DKIM 憑證加解密（`channel_crypto`） |

**原則：**
- **Route／Worker 變薄**：HTTP 與佇列 I/O、授權閘在邊緣；金錢／額度／身分／密鑰不變式在 Domain。
- **Worker 跨容器複製：** `worker/lib/quota.js`、DKIM／channel decrypt 邏輯可能與 API Domain **各有一份**（分容器、避免大搬倉）。**改邏輯時必須雙邊同步**，並補兩邊測試。
- 未抽成 Domain 的路由仍可暫留 `routes_*.js` 檔名，但新增核心業務不得再塞回巨型 Route。

### 3.2 安全不變式（短清單）

開發與 AI 改碼時**不得違反**：

1. **BullMQ job 禁止**夾帶 `mwApiKey`／明文憑證；Worker 依 `tenantId`（或同等鍵）讀庫再解密。
2. **SSO exchange** 需設定 `SSO_HUB_SHARED_SECRET`，並驗證對應 header（缺密鑰 → 拒絕／503；錯簽 → 401）。
3. **billing confirm** 僅允許 `sandbox_sim`；正式金流靠 Airwallex webhook，且 **`AIRWALLEX_WEBHOOK_SECRET` 必填**（缺 → 503）。
4. **bounce ingest** 需 `BOUNCE_INGEST_SECRET`（header `x-bounce-ingest-secret`）。
5. **SSRF** 預設 **https-only**；僅 `SSRF_ALLOW_HTTP=1` 才放行 `http://` webhook／轉址目標。
6. **敏感路由限流**：Redis 失敗時 **fail-closed**（典型 503），不可默默放行。
7. **Settings vault**：Redis **只快取密文列**，**不快取已解密 secrets**。新的 runtime 讀取走 `runtime_settings`；Vault 僅過渡。
8. **Worker 業務表**（tenants、dispatch、channels、quota、bounce 等）本階段不改。
9. **Directus ops 內部端點** `/api/v1/internal/directus-ops/*`：獨立 `DIRECTUS_OPS_SECRET`（缺 → 503；錯簽 → 401；timing-safe）。公網 Nginx 拒絕 `/api/v1/internal/`。Flow 只打 `http://sendemail-api:8096`。禁止把 ops secret 明文寫進 Directus Flow。

---

## 4. 前端程式規範（`web/src/app/`）
- **目錄結構：** 採用 App Router 扁平化分頁元件架構，所有功能分頁直接置於 `web/src/app/`（如 `page.js`、`authView.js`、`billingTab.js`、`domainsTab.js`、`automationsTab.js`、`opsRiskTab.js`），由主工作台 `web/src/app/page.js` 統一引入切換。
- **程式碼拆分原則：** 新增大型管理介面（如 CMS / 金鑰設定）時建立獨立元件檔（如 `cmsAdminTab.js`），避免單次 Shell Heredoc 過長。
- **權限 UI：** SuperAdmin／危險操作（Ban、spam-learn、webhook、Playground）須依 session／API 閘顯示，並對破壞性動作要求 confirm；預設偏向 sandbox。
- **官網（www）內容：** 由獨立 Directus（`http://global-directus:8055`）提供；Next 只經 `web/src/lib/cms/` 讀取。控制台 Tab **不要**改成 TypeScript；僅 CMS 讀取層與 `/api/revalidate`、`/api/preview`、`/api/draft/*` 進 `tsc`。
- **官網內容不變式：**
  1. **發布才清快取：** Directus Flow 僅在內容變成已發布時 `POST http://sendemail-web:8095/api/revalidate`（`x-cms-revalidate-secret`）；草稿儲存不得清正式頁。
  2. **欄位級英文 fallback：** 在 Next 讀取層（`resolveLocaleFallback`），不靠 Directus 查詢參數。
  3. **雙權杖：** 訪客只用 `DIRECTUS_READ_TOKEN`（published）；Draft Mode 才用 `DIRECTUS_PREVIEW_TOKEN`。禁止 `NEXT_PUBLIC_*` 暴露 token。
  4. **顯示價在 Directus `supported_currencies`：** www 與 `/api/v1/public/cms` 的展示金額讀 Directus。結帳仍用 MariaDB `subscription_plans` / `TOPUP_PACKAGES`，本階段不改扣款金額。Airwallex 上線前須對齊顯示價與扣款價。
  5. **客戶** Billing（方案、結帳、自己的 ledger）與 SSO、bounce **留在** `app.sendemail.ai`。控制台分頁名稱為 **Billing**；SuperAdmin Global Command Center 已從控制台移除。**SuperAdmin 營運 UI**（KPI、租戶清單、加點、改月額度、凍結／解凍）在 Directus：唯讀投影 `saas_*` + 指令集合 `saas_ops_commands`。Directus **禁止**直寫 `sendemail_saas`。Ops & Bounces 仍留在控制台。內部 CMS／幣別／非機密 ops 以 Directus 為準。
  6. **禁止**在 sendemail-saas compose 重建內嵌 `sendemail-directus`；Directus 伺服器密鑰只存在 `/home/docker-apps/directus/.env`。
  7. **Secrets 只留 `.env`。** Directus 不存 Turnstile secret、OAuth secret、Airwallex API key／webhook secret、Cloudflare token、Telegram bot token。
  8. **非機密 ops 欄位**（`turnstile_site_key`、`cloudflare_zone_id`、`airwallex_client_id`、`airwallex_env`、`airwallex_api_version`、`default_locale`、`ops_telegram_chat_id`）以 Directus singleton `ops_settings` 為準（僅 SuperAdmin／Administrator）。預設以 Directus 為準，對應 `.env` 鍵留空，以免 Directus 空白時誤用環境值。讀取順序：Directus 非空 → `.env` → 舊 Vault（過渡）。
  9. Public Reader 可讀已發布行銷內容、`languages`、`supported_currencies`；**不可**讀 `ops_settings`。`sendemail-api` 用伺服器專用 `DIRECTUS_API_TOKEN` 讀 `ops_settings`。禁止 `NEXT_PUBLIC_*` 暴露任何 Directus token。

---

## 5. 環境變數清單（`.env` 鍵名，嚴禁寫入明文密碼）

與倉庫根目錄 `.env.example` 對齊分類。缺關鍵密鑰時的典型行為：**503**（服務未設定）或**拒絕內部旁路**（錯／缺 header → 401／403）。

### 基礎
- `NODE_ENV`、`API_PORT`、`WEB_PORT`

### 資料庫（MariaDB）
- `DB_HOST`、`DB_PORT`、`DB_NAME`、`DB_USER`、`DB_PASSWORD`

### 快取／佇列（Redis DB 14）
- `REDIS_HOST`、`REDIS_PORT`、`REDIS_PASSWORD`、`REDIS_DB`（固定 `14`）

### 內網微服務
- `CHECKEMAIL_INTERNAL_URL`、`CHECKEMAIL_INTERNAL_TOKEN`（空＝不送 `X-Internal-Token`，rollout-safe）
- `MAILWIZZ_INTERNAL_URL`、`MAILWIZZ_PUBLIC_URL`
- `API_INTERNAL_URL`（smtp-bounce → API ingest；Docker 預設指向 `sendemail-api` 的 ingest 路徑）

### 管理／Webhook／邀請
- `SAAS_ADMIN_SECRET`（`x-admin-secret` 系統管線）
- `WEBHOOK_SIGNING_SECRET`
- `BETA_INVITE_CODE`
- `SETTINGS_MASTER_KEY`（舊 system_settings vault AES，僅過渡讀取；空則由 `DB_PASSWORD` 派生——生產宜明確設定）

### Bounce／Tracking／熔斷
- `BOUNCE_INGEST_SECRET`（缺／錯 → ingest 拒絕）
- `TRACKING_LINK_SECRET`（click 簽章；可回退 `WEBHOOK_SIGNING_SECRET`）
- `CIRCUIT_MIN_DENOM`、`CIRCUIT_HARD_RATE`、`CIRCUIT_COMPLAINT_RATE`
- `TRACKING_DEDUP_WINDOW_MS`

### Auth／Billing hardening
- `SSO_HUB_SHARED_SECRET`（缺 → SSO exchange **503** `SSO_HUB_NOT_CONFIGURED`）
- `AUTH_ISSUER`（OAuth 閘道預設 issuer；`auth.checkemail.ai` 依 Host 覆寫）
- `GOOGLE_CLIENT_ID`／`GOOGLE_CLIENT_SECRET`（Wave E Google 登入；缺則 Google 入口 503，密碼／OTP 仍可用）
- `GITHUB_CLIENT_ID`／`GITHUB_CLIENT_SECRET`
- `TURNSTILE_SECRET_KEY`（secret；只留 `.env`）
- `AIRWALLEX_API_KEY`／`AIRWALLEX_WEBHOOK_SECRET`（缺 webhook secret → **503**；錯簽 → 401）
- `CLOUDFLARE_API_TOKEN`、`OPS_TELEGRAM_BOT_TOKEN`（secrets；只留 `.env`）
- `SUPERADMIN_EMAILS`（逗號分隔；**allow-list only**，無首位用戶自動升權。生產維持空白；SuperAdmin 營運改走 Directus）
- `DIRECTUS_OPS_SECRET`（Directus 內部營運端點；缺 → 503；錯簽 → 401。禁止重用 `SAAS_ADMIN_SECRET`）
- `DIRECTUS_OPS_TOKEN`（SaaS Ops Sync；寫投影／讀寫指令狀態。禁止用 `DIRECTUS_API_TOKEN` 寫 `saas_*`）

### 非機密 ops（Directus `ops_settings` 為準；對應 `.env` 預設留空）
- `TURNSTILE_SITE_KEY`、`CLOUDFLARE_ZONE_ID`、`AIRWALLEX_CLIENT_ID`、`AIRWALLEX_ENV`、`AIRWALLEX_API_VERSION`、`DEFAULT_LOCALE`、`OPS_TELEGRAM_CHAT_ID`
- 預設以 Directus `ops_settings` 為準，`.env` 留空以免覆寫後台修改。僅當 Directus 欄位空白時才讀 `.env`，再過渡回退舊 Vault。

### Secrets／Auth migration／SSRF
- `CHANNEL_CREDENTIALS_KEY`（通道憑證 AES；可回退 `SETTINGS_MASTER_KEY` → `DB_PASSWORD`；皆缺 → 寫入憑證路徑 **503**）
- `DKIM_PRIVATE_KEY_SECRET`（可選專用；否則同 channel 金鑰鏈；皆缺 → 建域等路徑 **503**）
- `ALLOW_LEGACY_API_TOKEN`（`1`＝允許明文 `tenants.api_token`；**預設關**）
- `SSRF_ALLOW_HTTP`（`1`＝允許 http webhook 目標；**預設關＝https-only**）

### Directus（sendemail-web 與 sendemail-api 伺服器端）
- `DIRECTUS_URL`（容器內網，必須為 `http://global-directus:8055`）
- `DIRECTUS_READ_TOKEN`、`DIRECTUS_PREVIEW_TOKEN`（靜態權杖；只留伺服器。Public Reader 可讀顯示幣別與 languages，不可讀 `ops_settings`）
- `DIRECTUS_API_TOKEN`（sendemail-api 專用；可讀 `ops_settings`。禁止給瀏覽器或 `NEXT_PUBLIC_*`。**不可**讀寫 `saas_*`）
- `DIRECTUS_OPS_TOKEN`、`DIRECTUS_OPS_SECRET`（見上；只留伺服器 `.env`）
- `CMS_REVALIDATE_SECRET`（Flow → `/api/revalidate`）、`CMS_PREVIEW_SECRET`（Live Preview query）

Directus 伺服器 `KEY`／`SECRET`／`ADMIN_*`／DB 密碼**不**放在 sendemail-saas 當真相來源；見 `/home/docker-apps/directus/.env`。設定細節與 bootstrap：`directus/README.md`。

---

## 6. 宿主機執行環境限制
- **宿主機未安裝 `node` / `npm`**：Node.js 環境僅存在於 Docker 容器（`sendemail-api`、`sendemail-web`、`sendemail-worker`）內部。
- **文本／程式碼修改規範**：在宿主機批次修改程式碼或 JSON 處理時，統一使用系統內建 `python3`（禁止在宿主機直接呼叫 `node`）。

---

## 7. 文件層級說明
`docs/refactor/`（審計清單、MASTER-PLAN、PHASE-STATUS 等）為短期重構過程檔，便於對照 Phase 0–5；**正式長期規範以本文件、`docs/ROADMAP_V4_2_PRODUCTION.md`、`docs/API_REFERENCE.md` 為準**，勿把過程審計全文當作執行契約。

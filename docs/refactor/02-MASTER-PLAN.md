# SendEmail SaaS — 重構總藍圖（v1）

> 依據：`00-FILE-INVENTORY.md`（74/74 已審）＋`01-AUDIT-REPORT.md`（約 **高 44／中 86／低 75**）  
> 範圍：僅 `sendemail-saas`（api / web / worker / smtp-bounce）。**不改** `php-site-03/public_html`（MailWizz 僅作引擎參考）。  
> 約束：維持 ES Modules、Express 路由註冊模式、`global_auth`＋`sendemail_saas` 雙庫、Redis DB 14、禁止 `docker compose down -v`。

---

## 0. 執行摘要

體檢顯示系統已具備若干正向基礎（`billing_guard` 條件式扣額、`fulfillPaidOrder` 的 `FOR UPDATE`、出站 webhook HMAC＋SSRF guard、參數化 SQL 為主），但**金錢／額度／身分／密鑰**仍大量散落在 Route／UI／Worker，形成可直接兌現額度、偽造登入、跨租戶洩漏與密鑰進 Redis 的高風險面。

重構目標不是重寫技術棧，而是把核心不變式抽到可測試的 **Domain／Service 層**，Route／Worker／UI 只做 I/O 與授權閘。

---

## 1. 目標目錄藍圖（`api/` 為準，worker 共用）

建議在 `api/` 新增（並讓 `worker/` 以相對路徑或之後抽出的 `packages/core` 共用同一套純函式；**第一階段先複製／symlink 最小集合，避免大搬倉**）：

```
api/
  domains/
    auth/           # 註冊、session、SSO 驗證、ensureTenant、密碼 token
    billing/        # 方案、加購、fulfill、adjust、quota reserve/refund、ledger
    dispatch/       # 寄信入隊、冪等鍵、失敗退額、tracking 連結簽章
    reputation/     # bounce ingest、熔斷、suppressions、spam-learn 閘
    channels/       # 通道憑證加解密、選路
    domains-dns/    # DKIM 金鑰保管、DNS verify、share token
    automations/    # flow/steps txn、事件冪等、DAG 扣額委派 billing
    webhooks/       # endpoint CRUD、簽章、出站投遞佇列
    cms/            # 公開 CMS 讀取、SuperAdmin 寫入
    security/       # ssrf_guard、rate_limiter、settings_vault、internal auth
  routes/           # 現有 routes_*.js 逐步變薄（可暫留原檔名）
```

`web/` 不建 Domain；改為：
- 計費／方案只讀 API／CMS
- SuperAdmin Tab 依 session 角色顯示
- 危險操作統一 `confirm`／sandbox 強制策略

`worker/`：
- 所有扣額／退額呼叫與 API 同一 `domains/billing`
- job payload **禁止**夾帶 `mwApiKey`／明文憑證；改為 worker 端依 `tenant_id` 讀庫解密
- 排程（quota reset）必須「鎖＋清零」同 transaction

---

## 2. 領域邊界與不變式（必須寫進測試）

| Domain | 核心不變式 |
|--------|------------|
| **Auth** | SSO／OAuth 必須驗證 id_token／code；`ensureTenant` 不得因 email 命中就奪 `owner_user_id`；註冊／session／api_keys 同 txn |
| **Billing** | 一切加點須金流證明或明確 sandbox 旗標；`adjust` 寫 ledger＋`FOR UPDATE`；reserve／refund 唯一入口；月重置鎖與 `used_quota=0` 原子 |
| **Dispatch** | `Idempotency-Key`；扣額→dispatch 列→入隊可補償；失敗必退額；job 無密鑰 |
| **Reputation** | 內部 ingest 需 shared secret／HMAC（非可偽造 header）；多表寫入 txn；spam-learn 僅 SuperAdmin 或隔離模型 |
| **Security** | Vault 僅 `SETTINGS_MASTER_KEY`（禁止 `DB_PASSWORD` 回退進生產）；Redis 不快取明文 secrets；SSRF 修括號正則＋連線釘選 IP |
| **RBAC** | SuperAdmin **僅** `SUPERADMIN_EMAILS`（或明確 role 欄）；廢除「最小 user id 即超管」 |

---

## 3. 分階段重構排程

### Phase 0 — 緊急止血（1～3 天，可單獨 hotfix） — ✅ 完成

不搬目錄，先修可被利用的洞：

1. **關閉／加固 SSO exchange**：未驗證 OAuth 前拒絕；或僅允許已驗證 portal 內網 HMAC。 ✅（`x-sso-hub-secret`）
2. **billing confirm**：非 sandbox 禁止無金流證明的 fulfill；Airwallex webhook **secret 必填**，用 `timingSafeEqual`。 ✅
3. **reset-logs**：改 SuperAdmin only；Overview 停止對一般租戶請求。 ✅
4. **bounce 內部認證**：`smtp-bounce` ↔ API 共用 `BOUNCE_INGEST_SECRET`（header HMAC）；監聽改 `127.0.0.1` 或 Docker 內網。 ✅
5. **suppressions INSERT** 欄位／值數對齊（明確 bug）。 ✅
6. **tracking 開放轉址**：`u` 必須為寄信時簽章 URL 或 allowlist。 ✅
7. **templatesTab iframe**：`sandbox`＋消毒或 blob URL 隔離。 ✅（`sandbox=""`）
8. **廢除首用戶自動 SuperAdmin**（改強制 `SUPERADMIN_EMAILS`）。 ✅

驗收：針對上述路徑補 Feature／單元測試；`api`／`worker` 既有 `npm test`／`npm run lint` 全過。

### Phase 1 — Billing & Auth Domain（1～2 週） — ✅ 完成

- 抽出 `domains/billing`：合併 `billing_guard`、`TOPUP_PACKAGES`、`fulfillPaidOrder`、`adjust`、oauth_live／sso 重複 checkout。 ✅
- 抽出 `domains/auth`：`ensureTenant`、註冊額度常數單一來源、email 驗證解鎖 txn。 ✅
- 刪／合併雙軌 `routes_billing_oauth_live` vs `routes_billing_sso`（保留一條註冊路徑）。 ✅（邏輯抽 domain；路由仍雙檔薄層＋`next()`）
- Web：`PLANS` 改讀公開 CMS／plans API；billingTab 移除自動 confirm；超管 UI 閘。 ✅

### Phase 2 — Dispatch / Worker 一致性（1～2 週） — ✅ 完成

- `domains/dispatch`：冪等、txn／outbox、失敗退額。 ✅
- `dag_engine` 改呼叫同一 reserve；禁止自寫 `used_quota+1`。 ✅
- `quota_scheduler`：`BEGIN` → 佔鎖列 → 清零 → `COMMIT`；失敗不留「假已執行」。 ✅
- Job payload 去密鑰；`channel_dispatcher`／vault 獨立 master key。 ✅
- Redis 快取改存密文或僅非 secret 鍵。 ✅（vault 測試覆蓋）

### Phase 3 — Reputation / Webhooks / Tracking（1 週） — ✅ 完成

- bounce／complaint 多表 txn；熔斷閾值設定化。 ✅（`CIRCUIT_*`）
- webhook 列表不回傳完整 `signing_secret`（僅建立時一次）；test 只打單一 endpoint；出站改佇列重試。 ✅
- spam-learn 權限與／或 per-tenant 模型隔離。 ✅（SuperAdmin only）
- 開信像素 rate limit＋去重。 ✅（`TRACKING_DEDUP_WINDOW_MS`）

### Phase 4 — 安全橫切與 SSRF（3～5 天） — ✅ 完成

- 統一 `api/ssrf_guard.js` 與 `worker/ssrf_guard.js`（修 IPv6 括號、限制 https、連線釘選）。 ✅
- 限流 Redis 失敗策略改為對敏感路由 fail-closed。 ✅
- 淘汰明文 `tenants.api_token` 認證路徑（遷移期雙讀後刪）。 ✅（`ALLOW_LEGACY_API_TOKEN` 閘）
- DKIM private key 加密落庫；`SELECT` 避免 `*`。 ✅

### Phase 5 — 前端衛生與文件（並行／收尾） — ✅ 完成（文件／deploy）；前端殘項見 status

- SuperAdmin／Ban／Learn／Playground 危險操作 confirm；Playground 預設強制 sandbox。 ⚠️ 部分（Ban／Ops confirm＋CMS 閘＋Playground 預設 sandbox；billing SA／Playground 關閉 sandbox 仍可再加強）
- Marketing JSON-LD 消毒（禁止 `</script>` 破出）。 ⚠️ 仍以 `JSON.stringify`（建議後續替換 `</`）
- 修正 OpenAPI `servers`＋路徑雙重 `/api/v1`；補齊實作路由。 ✅
- `.env.example` 補 `SETTINGS_MASTER_KEY`、`SUPERADMIN_EMAILS`、`BOUNCE_INGEST_SECRET`、`API_INTERNAL_URL`。 ✅
- Deploy：worker `npm ci`；必要時 rebuild `smtp-bounce-receiver`（仍禁止 `down -v`）。 ✅
- Schema：Route／Worker 內 `CREATE TABLE IF NOT EXISTS` 遷到正式 migration 流程。 ⏳ 未遷（`ensure_schema` 仍在；非本輪文件範圍）

---

## 4. 建議模組對應（現況 → 目標）

| 現況檔 | 遷入 |
|--------|------|
| `billing_guard.js`、`routes_billing_*.js` 套餐／fulfill | `domains/billing` |
| `routes_auth.js`、`routes_auth_security.js`、SSO exchange | `domains/auth` |
| `routes_send.js`、`dogfood_mailer.js`、tracking 簽章 | `domains/dispatch` |
| `routes_bounces.js`、`smtp-bounce`、suppressions、spam | `domains/reputation` |
| `routes_channels.js`、`channel_dispatcher.js` | `domains/channels` |
| `routes_domains.js`、`dns_poller.js` | `domains/domains-dns` |
| `routes_automations.js`、`dag_engine.js`、`ab_scheduler.js` | `domains/automations` |
| `routes_webhooks.js`、`webhook_emitter.js` | `domains/webhooks` |
| `routes_superadmin_cms.js`、settings 讀寫 | `domains/cms` + `security/settings_vault` |
| `ssrf_guard.js`、`rate_limiter.js`、`settings_vault.js` | `domains/security` |

---

## 5. 測試與品質閘門

| 套件 | 現有 | 重構期間最低要求 |
|------|------|------------------|
| `api/` | `test`／`lint` | 每修高風險路徑加回歸；billing／auth／ssrf 必測 |
| `worker/` | `test`／`lint` | quota reset 原子性、DAG 扣額冪等、payload 無密鑰 |
| `web/` | 缺 lint／test | 至少補危险操作與 SuperAdmin 閘的輕量測試或手動 checklist |
| CI deploy | pull＋build 三服務 | 對齊 rebuild 清單；文件化 smtp-bounce |

橫切改動（auth、billing、錯誤格式）不得只跑單檔 filter；準備宣称可 deploy 前跑該套件完整 `npm test`／`npm run lint`。

---

## 6. 明確不做

- 不把 MailWizz `public_html` 納入本次重構倉。
- 不改為 Nest／Laravel／重寫 Next App Router 架構。
- 不以「改測試遷就錯誤行為」換 CI 綠燈。
- 不在未要求時 `git commit`／`git push`／`docker compose down -v`。

---

## 7. 優先級一覽（給排程用）

**P0（立刻）**：SSO 偽造登入、無金流 confirm 加點、webhook 免簽章、bounce 假標頭、reset-logs 跨租戶、首用戶超管、開放轉址、模板 XSS、suppressions SQL 形狀錯誤。  

**P1**：額度雙扣／失敗不退、月重置非原子、DAG 自扣額、job 夾密鑰、Vault／通道 `DB_PASSWORD` 金鑰、明文 api_token。  

**P2**：雙軌 billing 路由、Magic Numbers 設定化、N+1、OpenAPI／env 文件、UI confirm／角色閘、SSRF 深化。  

**P3**：命名、Dockerfile lockfile、低嚴重度可讀性。

---

*本藍圖由主 Agent 在全檔清單清零後，根據完整 `01-AUDIT-REPORT.md` 彙整；實作時以 Phase 0 hotfix 為第一 PR，再按 Domain 切片推進。*

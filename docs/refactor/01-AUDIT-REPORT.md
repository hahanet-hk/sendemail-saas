# SendEmail SaaS — 代碼體檢報告

> 專案：`C:\vps\home\docker-apps\sendemail-saas`  
> 技術棧：Express API + Next.js Web + BullMQ Worker + Rspamd + MariaDB + Redis  
> 審計維度（本專案專用，非 Laravel LMS）：
>
> 1. **計費／額度／租戶核心邏輯**是否寫死在 Route / UI 而未抽離 service／domain  
> 2. **多表寫入**是否缺少 transaction／樂觀鎖／`FOR UPDATE`／冪等  
> 3. **安全性**（SQL 注入、SSRF、secrets、`env` 濫用、webhook 簽章、CSRF、明文敏感資料）  
> 4. **租戶隔離／權限**（API Key、Session、SuperAdmin、跨 tenant 越權）  
> 5. **效能與資料庫**（N+1、迴圈查 DB、Magic Numbers、缺少 index 假設）  
> 6. **Worker／排程／外部通知**（BullMQ、MailWizz、CheckEmail、WhatsApp/Email、webhook emit）異常處理

---

## 高風險（金錢／額度／發送／交易一致性）

<!-- Subagent 追加：路徑:行號 + 問題說明 -->

- `api/server.js:90-97` — `GET /api/v1/billing/reset-logs` 僅 `authenticateTenant`，任意已登入租戶可讀全域 `quota_reset_logs`（無 SuperAdmin／角色閘），屬跨租戶營運資訊外洩。
- `api/server.js:41-42` — 舊式 `tenants.api_token` 以明文 `bearer` 等比對（`WHERE api_token=?`），與 hashed `api_keys` 並存；DB／log 外洩即等同長期 API 憑證失守。
- `api/lib/dogfood_mailer.js:13-50` — 系統信建立／補齊 `system@sendemail.ai` tenant、寫入 `email_dispatches`、再 `dispatchQueue.add` 分多步且無 transaction；佇列失敗會留下 `queued` 孤兒列，且 job 內夾帶 `mwApiKey`（`skipVerification: true`）。
- `api/lib/dogfood_mailer.js:19-22` — 自動建立系統租戶時硬編碼 `credit_balance/monthly_quota = 999999`，計費上限寫死在寄信輔助函式而非計費設定來源。
- `api/lib/settings_vault.js:8-13` — `SETTINGS_MASTER_KEY` 缺省時回退 `DB_PASSWORD` 派生 AES key；DB 密碼外洩＝全部 `system_settings` 密文可解，且改 DB 密碼會使既有密文失效。
- `api/lib/settings_vault.js:52-88` — Redis 快取 `sendemail:v42:system_settings_all` 存**已解密**全表 JSON（含 secrets，TTL 300s）；Redis 被讀等於金鑰庫被讀。
- `api/routes_auth.js:4-14` — `ensureTenant` 將 `credit_balance=1000`、`monthly_quota=1000` 與 Default API Key 寫死在 Route；若以 `email` 命中既有 tenant 會直接 `UPDATE owner_user_id` 奪取工作區，屬跨租戶／帳戶接管；tenant＋api_keys 多表寫入無 transaction。
- `api/routes_auth.js:24-34` — 註冊路徑串連 users → ensureTenant（tenants/api_keys）→ sessions，全程無 transaction／冪等，中途失敗可留下半完成帳號與額度列。
- `api/routes_auth_security.js:33-36` — 註冊成功後於 `res.json` 攔截器把 `monthly_quota`／`credit_balance` 改為 50，額度規則寫死在 middleware Route，且以 fire-and-forget `UPDATE`（無 await／txn）與回應體 `Object.assign` 雙寫，易與主註冊路徑競態。
- `api/routes_auth_security.js:50-55` — 驗證信：標記 token used 與 `GREATEST(...,1000)` 解鎖額度分兩步且無 transaction；並行請求可重複抬升額度；解鎖條件綁 `owner_user_id` 而非 token 的 `tenant_id`。
- `api/routes_automations.js:88-98` — `from-template` 先插 `automation_flows` 再迴圈插 `flow_steps`，無 transaction；中斷會留下無步驟的半套流程。
- `api/routes_automations.js:102-147` — `events/track` 對 goal 取消與 trigger 啟動多表／BullMQ 寫入無 transaction、無事件冪等鍵；同一事件可重複開跑；goal 取消迴圈內逐筆 UPDATE＋`getJob`。
- `api/routes_billing_oauth_live.js:67-94` — 加購套餐價格／點數（`pack_*`）與 checkout 建單寫死在 Route；Airwallex 建 intent 後才 INSERT order，外部成功／DB 失敗時一致性無補償。
- `api/routes_billing_oauth_live.js:97-106` — Airwallex webhook：若 vault／env 無 `airwallex_webhook_secret` 則**完全跳過簽章**並 `next()`，未配置時等同開放付款回調。
- `api/routes_billing_sso.js:102-156` — `POST /auth/sso/exchange` 信任客戶端自報的 `email`／`provider_uid`／`name`，無 OAuth code／id_token 驗證即可建 user／tenant／session cookie，屬未驗證身分登入（帳戶偽造／接管）。
- `api/routes_billing_sso.js:214-218` — `POST /billing/orders/:orderUid/confirm` 僅驗證 order 屬本 tenant 即呼叫 `fulfillPaidOrder` 標記 paid 並加點，**無金流成功證明**，sandbox／誤用可直接兌現額度。
- `api/routes_billing_sso.js:221-228` — webhook：secret 未設則不驗簽；有 secret 時用 `!==` 而非 `timingSafeEqual`；與 oauth_live 中介層疊加後，兌現邏輯仍落在此檔。
- `api/routes_billing_sso.js:268-274` — SuperAdmin `adjust` 直接改 `credit_balance`／`monthly_quota`，無 `credit_ledger`、無 `FOR UPDATE`／transaction，與 `fulfillPaidOrder` 帳本模型不一致。
- `api/routes_bounces.js:139-141` — `x-internal-service: sendemail-bounce-parser` 即可跳過 `auth`，標頭可偽造時等同未授權 ingest（抑制名單／信譽／熔斷寫入）。
- `api/routes_bounces.js:167-203` — hard／soft bounce 路徑寫入 `suppressions`、`tenants.reputation_score`、`bounce_events` 並觸發熔斷，多表無 transaction／鎖。
- `smtp-bounce/index.js:3,14,23,37` — Bounce receiver 對 ingest **僅**附加可偽造標頭 `x-internal-service: sendemail-bounce-parser`，無共用密鑰／HMAC／mTLS；`listen(PORT, '0.0.0.0')`；能連 SMTP:2525 的任一方即可灌 hard／soft／complaint（與 `routes_bounces` 信任該標頭構成完整未授權寫入鏈）。
- `api/routes_channels.js:3` — 憑證 AES 金鑰由 `DB_PASSWORD` 衍生，缺省時硬編碼 `"sendemail-secret"`；DB 密碼外洩或預設值會讓 `encrypted_credentials` 可解密。
- `api/routes_domains.js:128-138` — DKIM **private key 明文寫入** `sending_domains.dkim_private_key`；列表／verify 查 `SELECT *` 擴大洩漏面。
- `api/routes_suppressions.js:10` — `INSERT INTO suppressions (tenant_id,email,reason) VALUES (?,?,?,"api")`：**欄位數 3、值數 4**，與同專案其他寫入路徑（webhooks／verify／bounces）不一致；手動新增抑制名單極可能恒失敗或語意錯亂。
- `api/routes_superadmin_cms.js:16-18` — `checkSuperAdmin`：若不在 `SUPERADMIN_EMAILS`，**`global_auth.users` 最小 id（首個註冊用戶）自動視為 SuperAdmin**；可取得設定庫／幣別／CMS 寫入權（與 billing_sso 同模式，本檔為 CMS／vault 入口）。
- `api/routes_webhooks.js:75-80` — `GET /api/v1/webhooks` 回傳完整 `signing_secret` 明文；持該租戶 API Key／session 即可偽造出站簽章。
- `api/routes_tracking.js:22-30` — 公開 `GET /t/c/:uid` 對 `?u=` 僅檢查 `https?://` 前綴即 `302` 轉址，**未綁定原信連結、無簽章／allowlist**；可濫用 `app.sendemail.ai` 做開放轉址釣魚。
- `api/routes_spam.js:46-59` — 任一通過 `auth` 的租戶可呼叫 `/learnspam`／`/learnham` 污染**共用 Rspamd** 貝氏模型，影響全站垃圾信判定。
- `api/routes_send.js:43-61` — 已抽離 `reserveMonthlyQuota`／`refundMonthlyQuota`（佳），但扣額 → `INSERT email_dispatches` → `dispatchQueue.add` **無 transaction／冪等鍵**；客戶端重試可雙扣額雙入隊；queue 失敗雖退款，仍可能留下 `status=queued` 孤兒列。
- `api/routes_send.js:57` — BullMQ job payload 內嵌 `mwApiKey: req.tenant.mw_api_key`（MailWizz 密鑰進 Redis）。
- `web/src/app/authView.js:4-9` — 套餐額度／驗證點數／USD·HKD·TWD 價格寫死在前端 `PLANS`（Free 1k／Starter 25k…），計費展示與後端／CMS 方案來源脫鉤，易造成前後端報價不一致。
- `web/src/app/authView.js:32-43` — 「Google／Unified Portal SSO」直接 `POST /api/v1/auth/sso/exchange`，以客戶端自報 `email`／`provider_uid`／`name` 換 session（缺省 email 甚至捏造 `dev_*@sendemail.ai`）；前端主動觸發未驗證身分登入路徑（對應 API 側 SSO 缺口）。
- `web/src/app/templatesTab.js:91-92` — Live Preview `iframe srcDoc={renderTpl(html, vars)}` 注入**未消毒** HTML 且**無 `sandbox`**；`srcDoc` 與父頁同源，惡意模板／變數可執行腳本讀取 `se_session`（控制台 Stored XSS）。
- `web/src/app/billingTab.js:62-64` — 非 Airwallex（無 `client_secret`）時 UI **自動** `POST /billing/orders/:order_uid/confirm` 兌現；無付款成功確認、無 `confirm()`，對齊後端「無金流證明即可 fulfill」高風險路徑。
- `web/src/app/billingTab.js:70-76,128` — SuperAdmin `saAction` 將 `add_credits: 5000` 寫死在 UI；`adjust`／`freeze`／`unfreeze` 皆無 confirm，誤點即改額度或凍結租戶發送。
- `web/src/app/cmsAdminTab.js:34-47` — 元件內**無 SuperAdmin 閘**；一掛載即並行請求 `/superadmin/settings|cms/*|currencies`（含 vault）。與 `page.js` 對全租戶露出「CMS & Vault」疊加，完全仰賴 API 403／「首用戶即超管」後端模型。
- `web/src/app/opsRiskTab.js:60-62,19-29` — Ops `Ban`／`Release` 與 Bounce ingest **無 confirm**；控制台可自助灌 hard／complaint 觸發熔斷／抑制，Ban 直打營運封禁路徑。
- `web/src/app/overviewAnalytics.js:9-11,121-154` — Overview 對任意已登入租戶呼叫並渲染 `GET /api/v1/billing/reset-logs`（全域 `tenants_reset_count`／`total_quota_cleared`），UI 面擴大已標高風險的跨租戶營運洩漏。
- `web/src/app/playgroundTab.js:128-147,212-216` — Playground 以 session cookie（可選 Bearer）直接 `fetch` 真實 API；sandbox 預設開但可一鍵關閉且僅改寫 body 內既有 `sandbox` 欄；`verify_batch`／關閉 sandbox 的 `/send` 會扣驗證點／月額並真實入隊，無二次確認與額度警告。
- `worker/quota_scheduler.js:23-53` — 月重置以 `INSERT IGNORE quota_reset_logs(cycle_key)` 當鎖後才 `UPDATE tenants SET used_quota=0`，**無 transaction**：鎖寫入成功後若程序崩潰／DB 失敗，同 `cycle_key` 會被判定 `ALREADY_EXECUTED` 而**整月永不重置**；額度審計與實際清零非原子。
- `worker/dag_engine.js:47-71` — automation `send_email`：`used_quota < monthly_quota` 檢查與 `used_quota+1`／`INSERT email_dispatches`／`dispatchQueue.add` **無 transaction／FOR UPDATE／billing_guard**；併發可超賣；佇列失敗不退額；步驟非冪等，BullMQ 重試可雙扣額雙寄；且 payload 含 `mwApiKey`。
- `worker/automation_dispatch_payload.js:18`／`worker/worker.js:120` — `email-dispatch` job 明文夾帶 `mwApiKey`（MailWizz 金鑰進 Redis／BullMQ）；與 API `/send` 同模式，worker 消費端坐實此洩漏面。
- `worker/worker.js:217-224` — dispatch 失敗只標 `email_dispatches.status=failed` 並 emit webhook，**不退還** API／DAG 已預扣的 `used_quota`，失敗信永久佔額。
- `worker/channel_dispatcher.js:4` — 通道憑證 AES key = `SHA256(DB_PASSWORD || "sendemail-secret")`，與 API `routes_channels` 同缺陷；缺省硬編碼密語可解 `encrypted_credentials`（含 SMTP／OAuth refresh）。

## 中風險（架構混亂／N+1／權限／Magic Numbers／SSRF）

<!-- Subagent 追加：路徑:行號 + 問題說明 -->

- `api/server.js:39-40` — API Key 驗證 `SELECT … t.*`，把租戶列（可能含 `mw_api_key`／`api_token` 等）整包掛上 `req.tenant`，後續 handler 易誤用或經除錯外洩。
- `api/server.js:52,99,102` — 認證／health／全域 error handler 把 `e.message`／`err.message` 回給客戶端，易洩漏 DB／內部路徑細節。
- `api/server.js:63-70` — 限流 Magic Numbers 寫死在組裝層（`auth` 15／`dispatch` 120／`global` 600 per 60s），非設定化；與租戶方案額度無連動。
- `api/billing_guard.js:3-10` — `alertThrottle` 為行程內 `Map`：多 API replica 無效、程序重啟重置，且 key 只增不刪有記憶體成長風險；quota／credits webhook 告警不可靠。
- `api/billing_guard.js:15-25,81-90` — reserve 本身條件式 `UPDATE` 具原子性（佳），但告警用的 `before` 來自先前 `SELECT`，併發下 80%／100%／low-credits 閾值可能漏發或重複語意偏差。
- `api/billing_guard.js:74-76,128-130` — `refundMonthlyQuota`／`refundVerifyCredits` 以 `.catch(() => {})` 吞掉失敗，發送／驗證回滾時額度可能少退不自知。
- `api/billing_guard.js:51-54,110` — 閾值 Magic Numbers：`80`% 與 credits `lowThreshold = 100` 寫死在 guard，非租戶／方案設定。
- `api/rate_limiter.js:43-46` — Redis 異常時 **fail-open**（直接 `next()`），等同限流全面失效，可被刷爆 `/send`／`/verify`／login。
- `api/ssrf_guard.js:19` — IPv6 括號剝除正則誤寫為字面 `/^\[\vert{}\]$/g`（應為剝 `[`/`]`），括號形式位址無法正確正規化，私網判斷可能被繞過或誤判。
- `api/ssrf_guard.js:39-41,56-68` — 允許 `http:`；且只在驗證當下 `dns.lookup`，未在實際連線釘選解析 IP → DNS rebinding／TOCTOU SSRF 經典缺口。
- `api/ssrf_guard.js:22-26` — IPv6 僅粗判 ULA／link-local（`fc`/`fd`/`fe8`…），未覆蓋其他特殊用途區間；與「完整 SSRF deny-list」仍有落差。
- `api/lib/dogfood_mailer.js:3-10` — `issueAuthToken` 只 INSERT hashed token，無同 purpose 舊 token 失效／單次使用標記於此層保證，重發驗證信可能多枚並行有效。
- `api/lib/settings_vault.js:26-28` — `decryptSecret` 對非 `v1:` 前綴直接回傳原文（明文當密文存也能讀），`is_secret` 列若歷史資料未加密會長期明文。
- `api/routes_analytics.js:31-50` — summary 對 `email_dispatches`／`verification_batches`／`webhook_deliveries` 做**全歷史**聚合（無日期窗），隨資料量變全表掃；與 series 的 days 窗不一致。
- `api/routes_auth.js:11` — tenant `api_token` 以可還原字串（`se_live_`＋hex）存庫並在 ensure 路徑產生，屬長期密鑰明文落地。
- `api/routes_auth.js:52-56` — `/auth/session` 回傳完整 `req.tenant`（可能含 api_token／quota 等），過寬暴露。
- `api/routes_auth_security.js:18-19` — 註冊限流鍵依賴 `x-forwarded-for` 首段，反向代理未剝除時可被偽造繞過／撞桶。
- `api/routes_auth_security.js:33,54` — Magic Numbers：未驗證 50、驗證後 1000、註冊 2/h、登入 5/60s 皆寫死 Route。
- `api/routes_automations.js:132-136` — trigger 迴圈內對每個 flow 再查 `flow_steps`（N+1）。
- `api/routes_automations.js:164-169` — 建立 experiment 時 variant 預設 `sent/opens/clicks` 為示範數字寫入 DB，易被當成真實指標 evaluate。
- `api/routes_billing_oauth_live.js:19-30` — OAuth `state` 固定為 `google`／`github`，無 nonce／CSRF 綁定。
- `api/routes_billing_oauth_live.js:58` — callback 固定 `fetch('http://127.0.0.1:8096/...')` 交換 session，埠／位址寫死，環境錯置時失敗或打到錯誤程序。
- `api/routes_billing_oauth_live.js` / `api/routes_billing_sso.js` — 重複註冊 `/auth/sso/*`、`/billing/checkout`、`/billing/webhooks/airwallex`（server 先 oauth_live 後 sso），行為依賴註冊順序與 `next()`，架構雙軌易漂移。
- `api/routes_billing_sso.js:3-6,168-211` — `TOPUP_PACKAGES` 與 checkout／sandbox intent 邏輯寫死 Route（與 oauth_live 套餐表重複）；計費核心未抽離 domain service。
- `api/routes_billing_sso.js:68-73` — SuperAdmin：`SUPERADMIN_EMAILS` 外，**全域第一個 user id** 自動視為超管，權限模型脆弱。
- `api/routes_bounces.js:31-71` — 熔斷閾值（denom≥5、hard>5%、complaint>0.1%）、凍結與 ops 通知寫在 Route 模組；Magic Numbers 散落。
- `api/routes_bounces.js:73-136` — `registerBounceGuard` 與 `registerBounceRoutes` 重複掛載 `/api/v1/send` 凍結檢查（server 兩者皆註冊），邏輯重複且 hourly_limit 僅 guard 有。
- `api/routes_bounces.js:218-221` — `GET /bounces` 讀取時呼叫 `evaluateCircuitBreaker`，**查詢端點可能副作用凍結租戶**並發 ops 通知。
- `api/routes_channels.js:40-46` — 未驗證網域平台通道 `daily_limit=50` 寫死；`is_default` 清零與 INSERT 無 transaction，競態可多預設通道。
- `api/routes_domains.js:167-182` — 公開 share token 可讀 DNS 並觸發 `verifyDomainRow` 寫入驗證狀態；token 外洩即可被第三方反覆打 DNS／改 status（濫用／擾動）。
- `api/routes_send.js:8-10,54` — 收件人數無上限；`mode` 僅依 `cleanRec.length===1` 切 transactional／campaign，大陣列一次 suppressions 查詢＋一次扣額，易被濫用打爆配額與佇列。
- `api/routes_send.js:29-35` — sandbox／`se_test_` 與正式路徑皆未強制 `from_email` 屬於已驗證 `sending_domains`（若下游未再擋則可偽造 From）。
- `api/routes_verify.js:19-53` — 扣驗證點數 → 寫 batch／results → `addBulk` 無 DB transaction；失敗雖 `refundVerifyCredits`，中途中斷可留半成品 batch；`slice(0, 5000)` 為 Magic Number。
- `api/routes_webhooks.js:6-47` — 出站簽章（HMAC）與 `validateSafeWebhookUrl`＋`redirect:error` 正確；但對每個 endpoint **同步 await fetch** 再寫 deliveries，端點多時阻塞；失敗無重試。
- `api/routes_webhooks.js:110-114` — `POST .../webhooks/:id/test` 僅驗證 id 存在，卻 `dispatchTenantWebhooks(tenantId, …)` **打到該租戶全部啟用端點**，非僅 `:id`。
- `api/routes_webhooks.js:117-137` — `POST /webhooks/ingest` 僅靠租戶 `auth`（非內部／MailWizz 簽章）；持 Key 即可寫 suppressions 並觸發出站 webhook，缺事件冪等。
- `api/routes_webhooks.js:51-73` — 路由註冊時 `CREATE TABLE IF NOT EXISTS` webhook 表（schema 應走遷移）。
- `api/routes_templates.js:22-34` — 註冊時 `CREATE TABLE IF NOT EXISTS email_templates`；route 副作用改 schema。
- `api/routes_templates.js:36-37` — `GET /templates` 回傳全部 `html_template` 無分頁，模板多／HTML 大時響應膨脹。
- `api/routes_superadmin_cms.js:3-6,27-31` — `x-admin-secret` 與 `SAAS_ADMIN_SECRET` 使用 `===` 而非 `timingSafeEqual`。
- `api/routes_superadmin_cms.js:55-107` — 公開 `/api/v1/public/cms` 暴露完整 `plan_prices`／匯率；錯誤回傳 `err.message`。
- `api/routes_tracking.js:11-19` — 公開開信像素：知／猜 `dispatch_uid` 即可寫 `email_events`；**無 rate limit／去重**，可灌爆事件表。
- `api/routes_preflight.js:14-26` — 就緒分數閾值（25／15／20／10／35、spam≥6／≥3、readiness 80／50）寫死在 route。
- `api/routes_spam.js:30` — spam／warning 分界 Magic Numbers（6／3）與 preflight 重複硬編碼。
- `web/src/app/page.js:59-60,74-75` — 所有已登入使用者導覽皆露出「Billing & Admin」「CMS & Vault」並掛載對應 Tab；無 SuperAdmin／角色 UI 閘，超管／金鑰庫介面過度暴露（實際寫入仍依賴 API，但擴大攻擊與誤用面）。
- `web/src/middleware.js:7-8,23-32` — 主機分流信任 `x-forwarded-host`／`host` 首段；若反向代理未剝除客戶端偽造標頭，可被誘導走 www 的 marketing rewrite 行為（登入導向 `app` 本身為固定 URL，非開放 redirect）。
- `web/src/app/authView.js:78` — 註冊文案硬編碼「1,000 free monthly emails & 500 verify credits」，與 `PLANS`／後端 ensureTenant／auth_security 額度常數多處漂移。
- `web/src/app/billingTab.js:95-96,100,110` — 幣別下拉寫死 USD／HKD／TWD；額度展示 fallback `monthly_quota || 1000`；價格欄三元運算寫死在 UI（與 CMS 動態 `plan_prices` 雙軌）。
- `web/src/app/billingTab.js:26-30,119-128` — 每次進入 Billing 探測 `/superadmin/overview`；`sa.ok` 即渲染全域 KPI／租戶加點，超管面與訂閱 UI 耦合；Subscribe／Buy 無 confirm；`saAction` 失敗靜默。
- `web/src/app/cmsAdminTab.js:28-32,196-204` — 新增幣別預設 `plan_prices`／`topup_prices`（starter:29、growth:99、pack_*）**寫死前端**；刪語系／存 vault 多無 confirm 與失敗提示。
- `web/src/app/keysTab.js:19-21,30,35` — 建立後明文 secret 屬「只顯示一次」，但傳入 `SdkExamples apiKey={secret}`，完整金鑰進入可複製多語言 snippet；`revoke` 無 confirm。
- `web/src/app/webhooksTab.js:49-52` — 列表渲染 `signing_secret?.slice(0,12)`，依賴／延續 API 回傳完整 secret；建立黃框顯示一次可接受。
- `web/src/app/webhooksTab.js:36` — 成功訊息誤用 `` `\${d.event_type}` `` 跳脫，不會插值（可觀測性缺陷）。
- `web/src/app/toolsTab.js:42-47,190-198` — Learn Spam／Ham 無 confirm（共用 Bayes 污染面）；Dispatch Test **無 sandbox 開關**（對照 templates 預設 sandbox），易誤發／扣額。
- `web/src/app/toolsTab.js:73-84` — 進行中 verify 每 1.5s 輪詢 batches＋detail＋`onRefresh`，多開分頁放大負載。
- `web/src/app/domainsTab.js:20-33` — 刪域名／頻道無 confirm；多數 `fetch` 忽略 `!ok`／例外。
- `web/src/app/automationsTab.js:24-33,67-72` — Activate／Evaluate 無 confirm；失敗常無 `setMsg`。
- `web/src/app/playgroundTab.js:7,139,190-192` — `path` 自由輸入、無 `/api/v1/*` allowlist；持 Dashboard session 可從 UI 打任意同源 API（含 spam-learn／billing／keys 等），等同高權限互動式客戶端。
- `web/src/app/playgroundTab.js:95-101`／`sandboxTab.js:23-28` — UI 一鍵 Bayes Train／spam-learn，放大共用 Rspamd 模型污染面（對應 API 中風險）。
- `web/src/app/dns-share/[token]/page.js:11-23` — 公開頁以 share token 讀 DNS 並可反覆 `POST .../verify` 觸發驗證寫入；token 外洩＝未授權擾動域名 status（對應 `routes_domains` 公開 share 中風險）。
- `web/src/app/marketing/[[...slug]]/page.js:27-30` — `schema_jsonld` 經 `JSON.stringify` 後以 `dangerouslySetInnerHTML` 注入 `<script type="application/ld+json">`；`JSON.stringify` 不跳脫 `</script>`，SuperAdmin CMS 惡意／遭竄改內容可對公開行銷頁造成 stored XSS。
- `web/src/app/sandboxTab.js:18,30-35` — Clear All／增刪 suppressions 無確認與失敗提示；錯誤路徑靜默，易誤刪沙盒信或抑制名單。
- `worker/ab_scheduler.js:7-12` — A/B 評比對每個 variant 查的是**租戶全域** `email_events`（僅 `tenant_id`+`event_type`），未綁 experiment／variant／dispatch；各 variant 共用同一 `cnt`，勝者實為 `sent` 較小者，評比失真。
- `worker/ab_scheduler.js:2-16` — `LIMIT 20`／`5*60*1000` Magic；錯誤 `.catch(() => {})` 吞掉；完成 UPDATE 無條件／樂觀鎖，多 worker 實例可重複 evaluate。
- `worker/worker.js:227-232` — SIGTERM／SIGINT 清 `quotaTimer`／`dnsTimer` 並 close workers，但**未** `clearInterval(abTimer)`，排程句柄洩漏／重啟行為不一致。
- `worker/worker.js:101-116` — verify worker 以 job 內 `batchId`／`resultId` UPDATE，**無 `tenant_id` 條件**；batch 計數 `processed_count+1` 與 status 切換非原子／無鎖，併發下可能錯計或提前 `completed`。
- `worker/worker.js:158-168`／`channel_dispatcher.js:56-58` — `platform_*` 通道先 `daily_sent+=n` 再 `return null`，worker 落回 MailWizz；日額與實際寄送路徑語意混淆，且 `daily_sent` 檢查＋累加無 `FOR UPDATE`，併發可超 `daily_limit`。
- `worker/worker.js:189-215` — campaign 路徑依序建 list→逐址 subscribe→campaign；中途失敗留下 MailWizz 孤兒 list／半套訂閱；收件人迴圈為對外 N+1。
- `worker/worker.js:163-165,188,213-214` — 剛交給通道／MailWizz 即 emit `delivered`（非真實投遞回報），事件語意偏早，下游自動化／分析易誤判。
- `worker/worker.js:31-32,117,198,225` — Magic Numbers：`CHECKEMAIL_ATTEMPTS=3`、`RETRY_MS=500`、verify concurrency 8／dispatch 3、campaign `sendAt +60000`、`company[country_id]=223`。
- `worker/channel_dispatcher.js:55,79` — `daily_limit` 競態；連續失敗 `>=3` 改 `error` 寫死；BYO SMTP `host/port` 來自解密憑證，無 SSRF／私網釘選（worker 出站可打內網）。
- `worker/dag_engine.js:35-36,69-70` — delay 預設 60 分、time-travel `800ms`、queue `removeOnComplete/Fail` 與 backoff `2000` 皆 Magic；未走 `billing_guard` 與 API 扣額路徑不一致。
- `worker/dns_poller.js:17,37,44-45` — 輪詢窗 `45 SECOND`／`LIMIT 25`／啟動 5s／週期 60s；verified 時 `daily_limit=50` 解鎖寫死，與 channels 建立時 Magic 耦合。
- `docs/openapi.yaml:6-10,202-221` — `servers.url` 已含 `/api/v1`，後段路徑卻寫成 `/api/v1/tools/*`、`/api/v1/bounces`、`/api/v1/auth/*` 等，合併後變成 **`/api/v1/api/v1/...`**；同時 `securitySchemes` 為 `BearerAuth`，tools／sandbox 卻引用不存在的 `bearerAuth`（大小寫），規格無法正確套用 Bearer。
- `docs/openapi.yaml` — 相對實作大量漂移／缺頁：有實作但未列（例 `domains`、`channels`、`api-keys`、`analytics`、`auth/register|login|session`、`webhooks/:id/test|ingest`、`billing/orders/:uid/confirm`、`superadmin/settings|cms|currencies`、`public/cms`、`/api/health`）；已列 `/billing/reset-logs` 未標 SuperAdmin／跨租戶風險。客戶端／`apiDocsTab` 易依錯誤契約整合。
- `.env.example:1-28` — 範例鍵不完整：缺 `SETTINGS_MASTER_KEY`、`SUPERADMIN_EMAILS`、`API_INTERNAL_URL`、`SMTP_BOUNCE_PORT`、`RSPAMD_INTERNAL_URL`／`RSPAMD_URL`、`OPS_*`、`GOOGLE_*`／`GITHUB_*`、`AIRWALLEX_*`、`SSO_REDIRECT_URI` 等；新環境易沿用程式危險預設（首用戶即超管、vault 綁 `DB_PASSWORD`、bounce 僅靠預設內網 URL）。**無真密寫入（正向）**。
- `.github/workflows/deploy.yml:25-35,57` — `test` job 只對 `api` 做 `npm ci`，`worker` 直接 `npm test` 未安裝依賴（worker 測若 import bullmq／mysql2 會紅或吃到殘留）；deploy 僅重建 web／api／worker，**不含** `smtp-bounce-receiver`／`rspamd`，bounce Dockerfile／程式變更不會隨 main 自動上線。**無 `down -v`（正向）**。
- `docker-compose.yml:33-49` — `sendemail-rspamd` 用浮動標籤 `rspamd/rspamd:latest`（供應鏈／不可重現）；`smtp-bounce-receiver` 無 `env_file`，無法在 compose 層覆寫 `API_INTERNAL_URL`／埠以外設定。其餘服務埠綁 `127.0.0.1`、秘密走 `.env`（正向，無 compose 明文外洩）。
- `testing/ssrf_guard_suite.mjs` — 共用 SSRF 套件未測 IPv6 字面／`[::1]` 括號、未主張「禁止 http」、無 DNS rebinding／連線時再解析案例；與 `api/ssrf_guard.js` 已知括號正則缺陷對應，**測試缺口會讓回歸綠燈**。
- `testing/lint.mjs:24-27` — CI／套件 `lint` 僅 `node --check`，無未用變數／安全規則；`ssrf_guard_suite.mjs` 被 api／worker lint 一併 `--check` 但不執行斷言（執行靠 `*.test.js`）。
- `worker/ssrf_guard.js:19` — IPv6 括號剝除正則誤寫為字面 `/^\[\vert{}\]$/g`（與 `api/ssrf_guard.js` 同缺陷），括號形式位址無法正確正規化。
- `worker/ssrf_guard.js:39-41,56-68` — 允許 `http:`；只在驗證當下 `dns.lookup`，實際 `fetch` 未釘選解析 IP → DNS rebinding／TOCTOU SSRF（worker 出站 webhook 路徑）。
- `worker/ssrf_guard.js:22-26` — IPv6 僅粗判 ULA／link-local，特殊用途區間覆蓋不全。
- `worker/webhook_emitter.js:54-87` — 出站有 HMAC-SHA256（`t=,v1=`）＋`validateSafeWebhookUrl`＋`redirect:"error"`＋6s abort（正向）；但失敗**無重試佇列**、各端點同步 `await fetch`、`webhook_deliveries`／`suppressions` 以 `.catch(() => {})` 吞錯；事件冪等僅靠每次新 `evt_` UUID。
- `worker/prove-presend-policy.mjs:150-156,210-221` — 檔頭註解稱「不碰生產」，但 `main()` 預設跑 `probeLiveVerdicts()`，候選含 `https://checkemail.ai/api/v1/verify`；本機／內網失敗時會打到公開生產 verify。
- `worker/prove-probe-live.mjs:9-14,37-48` — 預設對**每個** base（含 `https://checkemail.ai/api/v1/verify`）與多組 email 連續 POST；無 dry-run／需顯式 opt-in 才打生產；並送 `X-Internal-Service: sendemail-worker`（未帶 `CHECKEMAIL_INTERNAL_TOKEN`，與正式 `worker.js` 不一致）。

## 低風險（命名／冗餘舊檔／可讀性／文件漂移）

<!-- Subagent 追加：路徑:行號 + 問題說明 -->

- `api/server.js:29-32` — `trust proxy`、JSON `5mb`、`connectionLimit: 10`、Redis `db` 預設 `14` 等 Magic／預設主機名寫死，環境誤配時行為隱晦。
- `api/server.js:66` — 以 monkey-patch `app.get/post/…` 包 async `catch(next)`，隱式全域行為，後續維護易漏接非標準 middleware。
- `api/server.js:58` — OpenAPI 端點 `Access-Control-Allow-Origin: *`（規格檔公開可接受，但與認證 API 同源政策並陳需文件化）。
- `api/auth.js:2-3` — `scryptSync` 未顯式傳 N/r/p（依 Node 預設）；`setSessionCookie` `Max-Age=${30 * 86400}` session 三十天 Magic Number。
- `api/auth.js` — 已審：密碼 scrypt＋`timingSafeEqual`、session cookie `HttpOnly; Secure; SameSite=Lax`、API key 只存 sha256，本批六維度無更高嚴重度缺陷。
- `api/rate_limiter.js:18` — `redis.on("error", () => {})` 靜默吞錯，營運無可見訊號（與 fail-open 疊加時更難查）。
- `api/rate_limiter.js` — Lua `INCR`+`PEXPIRE` 單 key 原子限流實作正確；問題集中在 fail-open 策略（見中風險）。
- `api/rate_limiter.test.js` — 已審，本批未發現符合六維度之問題（以 FakeRedis 覆蓋放行／429／Redis throw fail-open，測試本身無額度或租戶邏輯）。
- `api/ssrf_guard.test.js` — 已審，本批未發現符合六維度之問題（僅委派 `testing/ssrf_guard_suite.mjs`；缺陷在實作檔而非測試掛載）。
- `api/lib/settings_vault.js:112-146` — `upsertMany` 有 `beginTransaction`／rollback／釋放連線，且略過含 `****` 的遮罩值，此段寫入路徑相對乾淨。
- `api/routes_analytics.js:4,21` — `days` 預設／夾逼 7–30、`86400000` 毫秒為 Magic Number；`err.message` 回傳客戶端（資訊外洩輕微）。已審：參數化 SQL、`tenant_id` 隔離正確，無注入；未發現其他符合六維度之高風險問題。
- `api/routes_auth.js:16-20` — session TTL `30 * 86400000` Magic Number；登出刪 session 的 `.catch(() => {})` 吞錯。其餘密碼雜湊／key revoke 有租戶條件，已審。
- `api/routes_auth_security.js:7` — 拋棄式信箱域名 Set 寫死且過短，可維護性低。
- `api/routes_automations.js:12-19` — 模板 delay 預設 60／1440 等 Magic Numbers；Queue `removeOnComplete: 100` 寫死。
- `api/routes_billing_sso.js:16-66` — `fulfillPaidOrder` 具備 `FOR UPDATE`＋冪等 paid 短路徑（正向），但仍與 Route 同檔；訂閱週期 `INTERVAL 30 DAY` Magic Number。
- `api/routes_bounces.js:13-28` — ops Slack／Telegram 失敗僅 `.catch(() => {})`，無重試／死信；軟退 retry 4h／24h／3 次 Magic Numbers。
- `api/routes_channels.js:41,58` — weight 夾逼 1–1000 Magic Number；sandbox 列表 LIMIT 50。
- `api/routes_domains.js:4,7-10` — DNS resolver 寫死 1.1.1.1／8.8.8.8；`splitDomainParts` 以兩段當 root，對 `co.uk` 等複雜 TLD 會誤判。已審：域名 CRUD 皆帶 `tenant_id`；公開 share 有 token 格式檢查。
- `api/routes_preflight.js` — 整體乾淨：參數化 SQL、`tenant_id` 隔離、Rspamd 失敗降級；僅評分策略硬編碼（見中風險）。
- `api/routes_send.js:4` — 計費扣額已正確委派 `billing_guard.js`，未把公式散落 UI（正向）。
- `api/routes_spam.js:1` — `RSPAMD_INTERNAL_URL` 預設內網主機名，方向正確；本檔無直接 SQL 注入面。
- `api/routes_suppressions.js:2-4,13-15` — 列表／刪除有 `tenant_id` 約束；列表 `LIMIT 200` 無分頁游標。
- `api/routes_templates.js:3-18` — `extractVariables`／`renderTemplateString` 僅替換 `{{var}}`，無伺服端程式碼執行；變數未 HTML-escape（郵件情境通常可接受）。
- `api/routes_verify.js:68-89,125-153` — 批次查詢／匯出皆帶 `tenant_id`；CSV 有基本 escape；詳情 `LIMIT 200` 與全量 export 行為不一致需文件說明。
- `api/routes_webhooks.js:83-95` — 建立 endpoint 先跑 SSRF guard 再存 URL（正向）。
- `api/routes_tracking.js:3-7` — `injectTrackingHtml` 只改寫雙引號 `href="http(s)://..."`，單引號／無協議連結不會被追蹤（功能缺口）。
- `api/package.json` — 乾淨：`type:module`、依賴精簡；有 `test`／`lint` scripts，無 secrets 或危險 postinstall。
- `api/Dockerfile` — 乾淨：`node:22-alpine`、`npm install --omit=dev`、無 secrets／無特權；未 COPY lockfile，映像依賴解析不可重現（低）。
- `web/next.config.mjs` — 乾淨：僅 `output: 'standalone'`，無 insecure headers／rewrites／env 外洩設定。
- `web/package.json` — 乾淨依賴面（next／react）；缺 `lint`／`test` scripts，與 api 套件檢查慣例不一致。
- `web/Dockerfile` — 多階段 standalone 正確；同樣未鎖 lockfile；runner 僅拷 public／standalone／static，無把 `.env` bake 進映像（正向）。
- `web/src/app/layout.js` — 乾淨：metadata＋根 layout，無腳本注入／敏感資料。
- `web/src/app/robots.js` — 乾淨：allow 行銷路徑、disallow `/api/`／`/dns-share/`。
- `web/src/app/sitemap.js` — 乾淨：固定 www 行銷 URL 清單，無動態租戶資料。
- `web/src/app/page.js:24-29` — `loadSession` 無 `try/catch`，網路失敗時可能卡住 loading；Tab 全量靜態 import 增大首包（效能低）。Session／額度僅展示 API 回傳，未把扣額邏輯寫在 Route（正向）；無 localStorage 密鑰。
- `web/src/app/authView.js:81-82` — 同一 `<input>` 重複 `style` prop（後者覆蓋），可讀性差；`err`／`info` 以文字節點渲染（React 預設逃逸，XSS 面低）。forgot／reset／login 皆 cookie session 路徑，未把 password 存 localStorage（正向）。
- `web/src/app/billingTab.js:4-14` — Airwallex Elements 自 CDN 動態載入（供應鏈／缺 SRI）；`env` 依 intent 切 demo／prod。
- `web/src/app/automationsTab.js:7` — 預設 `delayMins=60` Magic Number；事件模擬預設 time-travel 開。
- `web/src/app/opsRiskTab.js:80` — UI 寫死 Retry `#/3`，與後端 soft bounce 次數需同步。
- `web/src/app/domainsTab.js:11` — SMTP 預設 port `587`；BYO 憑證僅表單 state（本檔無回顯密文）。
- `web/src/app/templatesTab.js:10-16` — 預設範例 HTML／變數寫死；Test Dispatch 預設 `sandbox=true`（正向）。
- `web/src/app/webhooksTab.js:30-31` — Test／Delete 無 confirm；deliveries 無分頁。
- `web/src/app/keysTab.js:12-13` — 列表僅 `key_prefix`（正向）。
- `web/src/app/*Tab.js`（E-web-tabs1）— 本批控制台 Tab **零** `window.confirm`；破壞性與付費操作皆一鍵直打 API。
- `web/src/app/profileTab.js:7-17` — 改密僅前端比對確認欄；min 8 僅 placeholder、未前端強制；`tenant` prop 未用；`r.json()` 無 try／catch。密碼不進 localStorage（正向）。
- `web/src/app/reset-password/page.js:1-3` — 僅掛 `AuthView`；token 由 query `?token=` 讀取（見 authView），Referer／瀏覽紀錄可能外洩 reset token（常見模式，嚴重度低）。本檔無額外邏輯缺陷。
- `web/src/app/apiDocsTab.js` — 客戶端簡易 YAML 解析僅供展示；內容以 `<code>`／文字節點渲染，無 HTML 注入；下載 Blob 同源（正向）。
- `web/src/app/sdkExamples.js:9,325-326` — 若父層傳入真實 `apiKey` 會嵌進可見／可複製 snippet（金鑰建立後導流，預期行為）；webhook 範例含 `timingSafeEqual`／`compare_digest`（文件正向）。
- `web/src/app/sandboxTab.js:37,59` — Rspamd 分界 Magic Numbers 6／3 與 API 重複；`html_body` 不以 `dangerouslySetInnerHTML` 渲染（正向，避 XSS）。
- `web/src/app/dns-share/[token]/page.js` — 域名／DNS 值以文字／`<code>` 渲染，無 HTML 注入；錯誤字串 React 逃逸（正向）。
- `web/src/app/marketing/MarketingClient.js:32-33` — `content_blocks`／SEO 欄位以 React 文字節點輸出（自動逃逸，非 HTML CMS）；定價來自 `plan_prices` 展示用（正向）。XSS 風險集中在 SSR JSON-LD（見中風險）。
- `web/src/app/marketing/[[...slug]]/page.js:3-6` — SSR 打內網 `http://sendemail-api:8096`（Docker 服務名），`slug`／`lang` 有 `encodeURIComponent`（正向）；CMS 失敗回退空 page。
- `web/src/app/playgroundTab.js:17-34` — 載入 templates `.catch(() => {})` 吞錯；response body 以文字渲染（正向）。
- `worker/worker.js:10-18,27-30` — pool `connectionLimit:10`、Redis DB 預設 14、CheckEmail／MailWizz 預設內網 URL；CheckEmail `LOOKUP_FAILED` 重試後 fail-closed（正向，不 fail-open）。
- `worker/quota_scheduler.js:7-17` — worker 啟動路徑 `CREATE TABLE IF NOT EXISTS quota_reset_logs`（schema 應走遷移）；`details_json` 含租戶 email 快照（營運稽核可接受，注意存取面已見 reset-logs 高風險）。
- `worker/quota_scheduler.js:1-5,68` — `getCycleKey` 以 UTC 年月為週期（正向意圖）；排程每 10 分鐘 Magic；`timer.unref()` 避免掛住進程（正向）。
- `worker/automation_dispatch_payload.js:14-28` — 預設 `skipVerification: !verify_before_send`（未設 cfg 則跳過驗證）；形狀與 `/send` 對齊（正向文件註解）。
- `worker/dag_engine.test.js` — 僅覆蓋 payload 形狀／`skipVerification` 布林；**未**測額度原子性、重試冪等、密鑰不進 Redis；並 assert `mwApiKey` 存在，強化現況而非防迴歸。
- `worker/dns_poller.js:3-4,27-35` — DNS 解析器寫死 1.1.1.1／8.8.8.8；依 id 更新域名列（系統輪詢可接受）；外層 try／log 不中斷排程（正向）。
- `worker/channel_dispatcher.js:48-50` — 選通道有 `tenant_id` 約束（正向租戶隔離）。
- `smtp-bounce/Dockerfile` — 已審：`node:20-alpine` 僅 COPY `index.js`，無 secrets／無特權旗標；未設非 root `USER`（容器衛生低）。
- `testing/lint.mjs` — 僅 `node --check` 語法掃描，非 ESLint／安全規則；覆蓋面屬煙霧測試（見測試缺口）。
- `testing/ssrf_guard_suite.mjs` — 已審：字面私網／localhost／credentials／DNS 混合解析等正向案例完整；**未覆蓋** IPv6 括號主機、`::1`／ULA 字面、DNS rebinding／連線釘選（無法抓住 `ssrf_guard.js` 已知括號正則缺陷）。
- `docker-compose.yml` — 已審：無內嵌密碼；`env_file: .env`；埠皆 `127.0.0.1` 綁定；無 `down -v`／無 privileged；`smtp-bounce-receiver`／`sendemail-web`／`rspamd` 未掛 `env_file`（bounce 靠程式預設 `API_INTERNAL_URL`）。
- `docker-compose.local.yml` — 已審：僅本機 nginx proxy＋`127.0.0.1` 埠，無 secrets／無 volume 清冊風險。
- `.env.example` — 已審：**無真密**（鍵皆空值）；正向。缺鍵見中風險。
- `.github/workflows/deploy.yml` — 已審：**無** `docker compose down -v`；僅 `up -d --build sendemail-web sendemail-api sendemail-worker`（符合部署界線）；SSH 用 GitHub secrets。缺口見中風險。
- `docs/openapi.yaml` — 路徑前綴／security scheme／路由覆蓋嚴重漂移（見中風險）；未發現內嵌真密。
- `worker/webhook_emitter.js:55` — `ep.events` 字串 `JSON.parse` 無 try；畸形 JSON 會中斷後續端點發送。
- `worker/webhook_emitter.js:25-30` — hard_bounce／complaint／unsubscribe 寫 `suppressions` 與 webhook emit 無 transaction（與 API 出站路徑同類一致性缺口，嚴重度低於計費）。
- `worker/ssrf_guard.test.js` — 已審：僅委派 `testing/ssrf_guard_suite.mjs`；缺陷在實作檔。
- `worker/package.json` — 乾淨：`type:module`、有 `test`／`lint`；無 secrets／危險 postinstall；prove 腳本未掛 npm scripts（誤跑面較小，但仍可 `node` 直跑）。
- `worker/Dockerfile` — `node:22-alpine`＋`npm install --omit=dev` 無 bake secrets（正向）；`COPY . .` 把 prove 腳本一併進映像；未鎖 lockfile（依賴不可重現，低）。
- `worker/prove-presend-policy.mjs:37-40` — 模擬 verify 只送 `X-Internal-Service`，未鏡射正式 worker 的 `CHECKEMAIL_INTERNAL_TOKEN`（證明腳本與生產行為漂移）。
- `smtp-bounce/index.js:23` — ingest `fetch` fire-and-forget＋`.catch(() => {})`，API 失敗無重試／可見訊號；DSN 解析 Magic／啟發式可接受。

## 掃描批次紀錄

| 批次 | 檔案數 | 狀態 | 備註 |
|------|--------|------|------|
| A-api-core | 9 | OK | server/auth/billing_guard/rate/ssrf/lib |
| B-api-routes1 | 9 | OK | analytics/auth/security/automations/billing/bounces/channels/domains |
| C-api-routes2 | 10 | OK | preflight/send/spam/cms/suppressions/templates/tracking/verify/webhooks/pkg |
| D-web-shell | 10 | OK | Dockerfile/next/middleware/layout/page/auth |
| E-web-tabs1 | 9 | OK | billing/domains/automations/ops/cms/keys/templates/webhooks/tools |
| F-web-tabs2 | 10 | OK | playground/sandbox/profile/analytics/docs/sdk/reset/dns/marketing |
| G-worker-core | 8 | OK | worker/ab/payload/channel/dag/dns/quota |
| H-worker-bounce | 8 | OK | webhook/ssrf/prove/pkg/Dockerfile/smtp-bounce |
| I-infra | 8 | OK | smtp-Dockerfile/testing/compose/env/deploy/openapi |

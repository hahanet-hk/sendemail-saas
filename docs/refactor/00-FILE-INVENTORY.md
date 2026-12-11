# SendEmail SaaS — 全專案檔案清單（代碼體檢）

> 範圍：`sendemail-saas`（api / web / worker / smtp-bounce / testing / compose / CI）  
> 排除：`vendor/`、`node_modules/`、`storage/`、`bootstrap/cache/`、`.git/`、`package-lock.json`、純文件 `docs/*.md`、未追蹤暫存 JSON  
> 不處理：`php-sites/php-site-03/public_html`（MailWizz，僅架構參考）

## api/

- [x] api/server.js
- [x] api/auth.js
- [x] api/billing_guard.js
- [x] api/rate_limiter.js
- [x] api/rate_limiter.test.js
- [x] api/ssrf_guard.js
- [x] api/ssrf_guard.test.js
- [x] api/lib/dogfood_mailer.js
- [x] api/lib/settings_vault.js
- [x] api/routes_analytics.js
- [x] api/routes_auth.js
- [x] api/routes_auth_security.js
- [x] api/routes_automations.js
- [x] api/routes_billing_oauth_live.js
- [x] api/routes_billing_sso.js
- [x] api/routes_bounces.js
- [x] api/routes_channels.js
- [x] api/routes_domains.js
- [x] api/routes_preflight.js
- [x] api/routes_send.js
- [x] api/routes_spam.js
- [x] api/routes_superadmin_cms.js
- [x] api/routes_suppressions.js
- [x] api/routes_templates.js
- [x] api/routes_tracking.js
- [x] api/routes_verify.js
- [x] api/routes_webhooks.js
- [x] api/package.json
- [x] api/Dockerfile

## web/

- [x] web/next.config.mjs
- [x] web/package.json
- [x] web/Dockerfile
- [x] web/src/middleware.js
- [x] web/src/app/layout.js
- [x] web/src/app/page.js
- [x] web/src/app/robots.js
- [x] web/src/app/sitemap.js
- [x] web/src/app/authView.js
- [x] web/src/app/billingTab.js
- [x] web/src/app/domainsTab.js
- [x] web/src/app/automationsTab.js
- [x] web/src/app/opsRiskTab.js
- [x] web/src/app/cmsAdminTab.js
- [x] web/src/app/keysTab.js
- [x] web/src/app/templatesTab.js
- [x] web/src/app/webhooksTab.js
- [x] web/src/app/toolsTab.js
- [x] web/src/app/playgroundTab.js
- [x] web/src/app/sandboxTab.js
- [x] web/src/app/profileTab.js
- [x] web/src/app/overviewAnalytics.js
- [x] web/src/app/apiDocsTab.js
- [x] web/src/app/sdkExamples.js
- [x] web/src/app/reset-password/page.js
- [x] web/src/app/dns-share/[token]/page.js
- [x] web/src/app/marketing/[[...slug]]/page.js
- [x] web/src/app/marketing/MarketingClient.js

## worker/

- [x] worker/worker.js
- [x] worker/ab_scheduler.js
- [x] worker/automation_dispatch_payload.js
- [x] worker/channel_dispatcher.js
- [x] worker/dag_engine.js
- [x] worker/dag_engine.test.js
- [x] worker/dns_poller.js
- [x] worker/quota_scheduler.js
- [x] worker/webhook_emitter.js
- [x] worker/ssrf_guard.js
- [x] worker/ssrf_guard.test.js
- [x] worker/prove-presend-policy.mjs
- [x] worker/prove-probe-live.mjs
- [x] worker/package.json
- [x] worker/Dockerfile

## smtp-bounce/

- [x] smtp-bounce/index.js
- [x] smtp-bounce/Dockerfile

## testing/

- [x] testing/lint.mjs
- [x] testing/ssrf_guard_suite.mjs

## 根目錄 / CI / Compose

- [x] docker-compose.yml
- [x] docker-compose.local.yml
- [x] .env.example
- [x] .github/workflows/deploy.yml
- [x] docs/openapi.yaml

## 統計

- 總檔案數：74
- 已勾選 `[x]`：74
- 未勾選 `[ ]`：0

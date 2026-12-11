# Phase 狀態（重構實作對照）

> 對照 `02-MASTER-PLAN.md`。僅依倉庫現況標記；未做項不標完成。  
> 更新：Phase 5 文件／OpenAPI／`.env.example`／deploy（本輪）。

| Phase | 狀態 | 摘要 |
|-------|------|------|
| **0** 緊急止血 | ✅ 完成 | SSO hub secret、confirm sandbox-only、reset-logs SA、bounce ingest secret、suppressions SQL、tracking HMAC、iframe sandbox、廢首用戶超管 |
| **1** Billing & Auth Domain | ✅ 完成 | `domains/auth`、`domains/billing`；路由薄層；plans API／billing 非 sandbox 不自動 confirm；CMS／SA UI 閘 |
| **2** Dispatch / Worker | ✅ 完成 | `domains/dispatch`；DAG／quota 與 billing 一致；job 去密鑰；channel key 鏈 |
| **3** Reputation / Webhooks / Tracking | ✅ 完成 | ingest txn＋`CIRCUIT_*`；webhook secret prefix；spam-learn SA；tracking dedup |
| **4** SSRF / 限流 / 密鑰 | ✅ 完成 | 統一 ssrf_guard、fail-closed 限流、`ALLOW_LEGACY_API_TOKEN`、DKIM／channel 加密鍵 |
| **5** 前端衛生與文件 | ✅ 完成（schema migration 另排） | OpenAPI／env／deploy／confirm／JSON-LD 已對齊；見下 |

## Phase 5 細項

| 項目 | 狀態 |
|------|------|
| OpenAPI `servers`＋去雙重 `/api/v1`；Phase0–4 關鍵路徑註記 | ✅ |
| `.env.example` 齊全（含 `SETTINGS_MASTER_KEY`、`API_INTERNAL_URL` 等） | ✅ |
| deploy：worker `npm ci`；rebuild `smtp-bounce-receiver`；禁 `down -v` | ✅ |
| SuperAdmin Tab 閘、Ops Ban／learn／webhook／Playground confirm、預設 sandbox | ✅ |
| Marketing JSON-LD `</script>` 消毒（`\u003c` 序列化） | ✅ |
| `CREATE TABLE IF NOT EXISTS` → 正式 migration | ⏳ 未做（後續） |

## 關鍵安全路徑（OpenAPI 已註）

- `POST /auth/sso/exchange` → `x-sso-hub-secret`
- `POST /billing/orders/{uid}/confirm` → sandbox-only
- `POST /bounces/ingest` → `x-bounce-ingest-secret`
- `GET /billing/reset-logs` → SuperAdmin
- `GET /t/c/{uid}` → 簽章 `s`
- `GET /webhooks` → `signing_secret_prefix` only

# Directus internal admin

Independent Directus for marketing CMS, display currencies, non-secret ops settings, and SuperAdmin billing ops. `app.sendemail.ai` stays the customer portal (Billing checkout, plans, ledger). SuperAdmin KPIs, tenant list, credit adjust, monthly quota, and freeze/unfreeze live in Directus. `sendemail-api` is the only write path into `sendemail_saas`. Directus DB user must not receive `sendemail_saas` grants. Secrets stay in sendemail-saas `.env` / Directus container env and must never be stored in Directus collections or Flow rows.

- Runtime: container `global-directus` in `/home/docker-apps/directus` (not a sendemail-saas compose service)
- Internal URL: `http://global-directus:8055`
- Host bind: `127.0.0.1:8055` only — do not publish Docker 8055 on `0.0.0.0`
- Admin UI: `https://admin.sendemail.ai` (Nginx reverse proxy to `http://127.0.0.1:8055`; Cloudflare Proxy / Access in front). SSH tunnel to `http://127.0.0.1:8055` remains available
- Database: `directus_sendemail` on the shared MariaDB host
- Directus server `KEY` / `SECRET` / `ADMIN_*` / DB password live in `/home/docker-apps/directus/.env`
- sendemail-saas `.env` holds client/server keys: `DIRECTUS_URL`, `DIRECTUS_READ_TOKEN`, `DIRECTUS_PREVIEW_TOKEN`, `DIRECTUS_API_TOKEN`, `DIRECTUS_OPS_TOKEN`, `DIRECTUS_OPS_SECRET`, `CMS_REVALIDATE_SECRET`, `CMS_PREVIEW_SECRET`
- Display prices live in Directus `supported_currencies`. Checkout still charges `subscription_plans` / `TOPUP_PACKAGES`. Align display vs charge before Airwallex go-live.
- Non-secret ops fields live in singleton `ops_settings` (Administrator only). 預設以 Directus `ops_settings` 為準，對應 `.env` 留空以免覆寫後台修改。

**Never** run `docker compose down -v`. Do not add `sendemail-directus` to this repo's compose or deploy rebuild list.

## 1. Directus is already running

Confirm:

```bash
docker ps --filter name=global-directus
curl -sS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8055/server/health
```

Admin credentials are `ADMIN_EMAIL` / `ADMIN_PASSWORD` in `/home/docker-apps/directus/.env`. Do not copy those values into sendemail-saas.

## 2. Apply schema + seed

Host has no Node. Run inside a Node container on `global-net`:

```bash
# Load admin creds without printing them, then:
# DIRECTUS_URL=http://global-directus:8055
node directus/bootstrap.mjs
```

This creates collections/fields/relations from the model, seeds five published pages (English hero each), navigation, site settings, `languages` (including `default_currency` / `is_active` / `sort_order`), `supported_currencies`, and empty-safe `ops_settings`.

Re-run is mostly idempotent for seed slugs (updates by slug). Prefer exporting a fresh snapshot after a successful apply:

```bash
docker exec global-directus npx directus schema snapshot /directus/snapshot-out.yaml
```

Committed `snapshot.yaml` documents the intended model for review; `bootstrap.mjs` is the supported first-boot path when the CLI snapshot has not been re-exported from a live instance yet.

## 2c. www header/footer chrome (`site_settings` + `navigation_items`)

Idempotent. Creates missing collections/fields only, seeds chrome defaults only when those fields or `navigation_items` are empty, and grants **read** on `site_settings` / `navigation_items` to Public Reader and Preview Reader. Does not change `saas_*` permissions.

```bash
# DIRECTUS_URL plus admin creds. Optional SENDEMAIL_ENV_PATH for CMS_REVALIDATE_SECRET.
node directus/bootstrap-nav-settings.mjs
```

www reads these through `getSiteSettings()` / `getNavigationItems()`. If Directus is down, returns 403, collections are missing, or fields are empty, the marketing header/footer keep the current defaults (SendEmail.ai, Home/Features/Pricing/Security/Docs, Console → `https://app.sendemail.ai`).

Logo files are served at `/cms-assets/{fileId}?w=240&h=48` (max 240×48, 512 KiB). Do not use `/api/` for these images: public Nginx sends `/api/` to `sendemail-api`.

Revalidate: `POST http://sendemail-web:8095/api/revalidate` already accepts `cms:settings` and `cms:nav`. The script attaches Flow **CMS chrome revalidate** for `site_settings` and `navigation_items` create/update/delete:

```json
{ "tags": ["cms:settings", "cms:nav"] }
```

Header: `x-cms-revalidate-secret`. Manual Flow is the same webhook as section 4, without a published-status filter (these collections have no draft flag).

## 2b. Copy live MariaDB currencies / locales

After bootstrap, copy current `supported_currencies` and `cms_locales` from MariaDB (idempotent; does not print secrets):

```bash
# DIRECTUS_URL plus admin creds, and DB_HOST/DB_USER/DB_PASSWORD/DB_NAME
node directus/migrate-currencies.mjs
```

Do not invent prices. If MariaDB is unreachable, stop and keep the last copied seed.

## 3. Roles, static tokens, and Flow (scripted)

After bootstrap:

```bash
# DIRECTUS_URL=http://global-directus:8055 plus admin creds from /home/docker-apps/directus/.env
node directus/provision-tokens.mjs
docker compose up -d sendemail-web   # pick up tokens; no rebuild required for token-only changes
```

This creates **Public Reader** / **Preview Reader** / **API Server** policies, writes `DIRECTUS_READ_TOKEN` / `DIRECTUS_PREVIEW_TOKEN` / `DIRECTUS_API_TOKEN` into sendemail-saas `.env` (reuses existing values when present; never prints them), and attaches a pages→`/api/revalidate` Flow. The webhook URL is `http://sendemail-web:8095/api/revalidate`. Public Reader may read `supported_currencies` and `languages`. Neither reader may read `ops_settings`. `DIRECTUS_API_TOKEN` is server-only for `sendemail-api`.

After tokens (or anytime on a running instance):

```bash
node directus/harden-local.mjs
```

This adds Flow condition **Only when published** (`status = published` → then revalidate webhook) and grants **Editor Policy** CRUD on marketing collections (pages, blocks, navigation, media, SEO). Editor must not read `ops_settings`, `supported_currencies`, users, permissions, or tokens.

### Roles (reference)

## 3b. Roles and static tokens (manual fallback)

### Roles

| Role | Purpose |
|---|---|
| Administrator (SuperAdmin) | Full access including `ops_settings`, `supported_currencies`, users, permissions |
| Editor | Marketing pages, blocks, navigation, media, SEO only. **No** `ops_settings`, **no** `supported_currencies`, **no** users/permissions/tokens |

Create **Editor** if bootstrap did not (Public role stays denied for content). Grant Editor CRUD on content collections; deny `directus_settings` schema / access-token admin.

### Tokens (Settings → Access Tokens)

| Env key | Role capability | Used by |
|---|---|---|
| `DIRECTUS_READ_TOKEN` | Read published marketing + public currencies/languages | `sendemail-web` public requests |
| `DIRECTUS_PREVIEW_TOKEN` | Read draft + published marketing + public currencies/languages | `sendemail-web` Draft Mode only |
| `DIRECTUS_API_TOKEN` | Server read including `ops_settings` | `sendemail-api` only |

Put values in sendemail-saas host `.env` only. Restart web **without rebuild** to pick up token changes:

```bash
docker compose up -d sendemail-web
```

Verify: READ token REST must not return drafts; PREVIEW token can. Never commit tokens.

## 4. Publish → cache Flow (manual)

Create a Flow that runs **only when content becomes published** (not on draft save):

- Triggers: update on `pages`, `block_*`, `navigation`, `site_settings` (and junctions as needed)
- Filter / condition: resulting page `status = published` (or owning page published for blocks)
- Operation: Webhook `POST http://sendemail-web:8095/api/revalidate`
  - Header: `x-cms-revalidate-secret: <CMS_REVALIDATE_SECRET>`
  - Body example: `{ "tags": ["cms:page:pricing", "cms:sitemap"] }`
  - If slug unknown: `{ "tags": ["cms:sitemap", "cms:nav"] }` (empty `tags` is rejected)

## 5. Live Preview URL

In Directus page preview settings:

- Production: `https://www.sendemail.ai/api/preview?secret=<CMS_PREVIEW_SECRET>&slug={{slug}}&locale={{locale}}`
- Local: `http://127.0.0.1:8095/api/preview?secret=<CMS_PREVIEW_SECRET>&slug={{slug}}&locale={{locale}}`

## 6. SuperAdmin billing ops (Phase 1)

Apply collections, permissions, Flow, and SaaS Ops Sync identity:

```bash
# DIRECTUS_URL plus admin creds. Optional: SENDEMAIL_ENV_PATH to write DIRECTUS_OPS_* without printing.
node directus/bootstrap-saas-ops.mjs
```

Collections (Administrator only; Editor / Public Reader / Preview Reader / API Server / Staff denied, including related Flows and revisions):

| Collection | Administrator | SaaS Ops Sync (`DIRECTUS_OPS_TOKEN`) |
|---|---|---|
| `saas_ops_kpis`, `saas_tenants`, `saas_audit_logs`, `saas_quota_reset_logs` | read | create/read/update |
| `saas_ops_commands` | create + read | read + update status |

Projection fields are a whitelist. Never copy `api_token`, `mw_api_key`, `mw_customer_uid`, `provider_intent_id`. `quota_reset_logs.details_json` emails are redacted into `details_redacted`.

Write path:

1. Administrator creates a `saas_ops_commands` row (`add_credits` default 5000 if amount empty, `set_quota`, `freeze`, `unfreeze`).
2. Flow `SaaS ops command process` POSTs `http://sendemail-api:8096/api/v1/internal/directus-ops/process-pending`.
3. Flow header uses `{{$env.DIRECTUS_OPS_SECRET}}`. Directus must set `FLOWS_ENV_ALLOW_LIST=DIRECTUS_OPS_SECRET` and the same secret in the Directus container env. The Flow row stores the template, not the secret.
4. `sendemail-api` also polls pending commands with `DIRECTUS_OPS_TOKEN` so a missed Flow still runs.
5. API applies the command in a transaction, writes `credit_ledger` on credit adjust, writes `superadmin_audit_logs` with the real actor email, then refreshes projections.

Public Nginx on www/app must deny `/api/v1/internal/` (`docs/nginx-deny-internal-api.conf`). Do not reload production Nginx until deploy is approved.

Customer console no longer shows SuperAdmin Global Command Center. Tab label is **Billing**. Old `/api/v1/superadmin/*` remains temporarily and is deprecated. `SUPERADMIN_EMAILS` stays empty.

## 7. Out of scope here

Auto-translate, GTM / Meta Pixel scripts, canvas editor, merging Directus users with `global_auth`, moving customer checkout into Directus, embedding Directus in sendemail-saas compose, dropping legacy MariaDB CMS/currency/settings tables, plan CRUD, tenant suspend/unsuspend, TOPUP package admin, display-price sync, worker freeze of already-queued jobs.

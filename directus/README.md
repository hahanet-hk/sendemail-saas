# Directus marketing CMS

Independent Directus for `www` / `sendemail.ai` content.

- Runtime: container `global-directus` in `/home/docker-apps/directus` (not a sendemail-saas compose service)
- Internal URL: `http://global-directus:8055`
- Host bind: `127.0.0.1:8055` only — use an SSH tunnel; do not publish a public hostname
- Database: `directus_sendemail` on the shared MariaDB host
- Directus server `KEY` / `SECRET` / `ADMIN_*` / DB password live in `/home/docker-apps/directus/.env`
- sendemail-saas `.env` holds only client keys: `DIRECTUS_URL`, `DIRECTUS_READ_TOKEN`, `DIRECTUS_PREVIEW_TOKEN`, `CMS_REVALIDATE_SECRET`, `CMS_PREVIEW_SECRET`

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

This creates collections/fields/relations from the model, seeds five published pages (English hero each), navigation, site settings, and the `languages` rows.

Re-run is mostly idempotent for seed slugs (updates by slug). Prefer exporting a fresh snapshot after a successful apply:

```bash
docker exec global-directus npx directus schema snapshot /directus/snapshot-out.yaml
```

Committed `snapshot.yaml` documents the intended model for review; `bootstrap.mjs` is the supported first-boot path when the CLI snapshot has not been re-exported from a live instance yet.

## 3. Roles, static tokens, and Flow (scripted)

After bootstrap:

```bash
# DIRECTUS_URL=http://global-directus:8055 plus admin creds from /home/docker-apps/directus/.env
node directus/provision-tokens.mjs
docker compose up -d sendemail-web   # pick up tokens; no rebuild required for token-only changes
```

This creates **Public Reader** / **Preview Reader** policies (published-only vs draft+published), writes `DIRECTUS_READ_TOKEN` / `DIRECTUS_PREVIEW_TOKEN` into sendemail-saas `.env`, and attaches a pages→`/api/revalidate` Flow. The webhook URL is `http://sendemail-web:8095/api/revalidate`.

After tokens (or anytime on a running instance):

```bash
node directus/harden-local.mjs
```

This adds Flow condition **Only when published** (`status = published` → then revalidate webhook) and grants **Editor Policy** CRUD on marketing collections (no schema/tokens). Reader policies are left unchanged.

### Roles (reference)

## 3b. Roles and static tokens (manual fallback)

### Roles

| Role | Purpose |
|---|---|
| Administrator | Engineers only — can change data model |
| Editor | Create/edit/publish pages, blocks, navigation, media. **No** schema settings, **no** token management |

Create **Editor** if bootstrap did not (Public role stays denied for content). Grant Editor CRUD on content collections; deny `directus_settings` schema / access-token admin.

### Tokens (Settings → Access Tokens)

| Env key | Role capability | Used by |
|---|---|---|
| `DIRECTUS_READ_TOKEN` | Read **published** only | `sendemail-web` public requests |
| `DIRECTUS_PREVIEW_TOKEN` | Read draft + published | `sendemail-web` Draft Mode only |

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

## 6. Out of scope here

Auto-translate, GTM / Meta Pixel scripts, canvas editor, merging Directus users with `global_auth`, moving console/billing/keys into Directus, embedding Directus in sendemail-saas compose.

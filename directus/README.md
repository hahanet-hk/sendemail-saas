# Directus marketing CMS

Independent Directus for `www` / `sendemail.ai` content. Database: `sendemail_cms` on the shared MariaDB host. Uploads: Docker volume `sendemail_directus_uploads`.

**Never** run `docker compose down -v` (deletes the uploads volume). Admin UI is bound to `127.0.0.1:8055` only — use an SSH tunnel; do not publish a public hostname in this phase.

## 1. Create the database (once)

Copy `create-db.sql.example` → a local `create-db.sql` (gitignored), replace `CHANGE_ME_DIRECTUS_DB_PASSWORD`, then:

```bash
ROOT_PW=$(docker exec global-mariadb printenv MYSQL_ROOT_PASSWORD)
docker exec -i global-mariadb mysql -u root -p"$ROOT_PW" < directus/create-db.sql
```

Fill root `.env` keys from `.env.example` (`DIRECTUS_*`, `CMS_*`, tokens after step 4).

## 2. Start Directus

```bash
docker compose up -d sendemail-directus
```

Open `http://127.0.0.1:8055` (or `DIRECTUS_PUBLIC_URL`). Log in with `DIRECTUS_ADMIN_EMAIL` / `DIRECTUS_ADMIN_PASSWORD`, then **change the admin password**. Prefer removing long-term reliance on bootstrap password env values after first login.

Confirm `sendemail_saas` schema was not altered.

## 3. Apply schema + seed

From a machine that can reach Directus (host or container network):

```bash
# Host example (Node 22+):
export DIRECTUS_URL=http://127.0.0.1:8055
export DIRECTUS_ADMIN_EMAIL=...
export DIRECTUS_ADMIN_PASSWORD=...
node directus/bootstrap.mjs
```

This creates collections/fields/relations from the model, seeds five published pages (English hero each), navigation, site settings, and the `languages` rows.

Re-run is mostly idempotent for seed slugs (updates by slug). Prefer exporting a fresh snapshot after a successful apply:

```bash
docker compose exec sendemail-directus npx directus schema snapshot /directus/uploads/../snapshot-out.yaml
# Then copy the file into the repo as directus/snapshot.yaml if you want CLI apply next time.
```

Committed `snapshot.yaml` documents the intended model for review; `bootstrap.mjs` is the supported first-boot path when the CLI snapshot has not been re-exported from a live instance yet.

## 4. Roles, static tokens, and Flow (scripted)

After bootstrap:

```bash
export DIRECTUS_URL=http://127.0.0.1:8055
export DIRECTUS_ADMIN_EMAIL=...
export DIRECTUS_ADMIN_PASSWORD=...
# Do not export DIRECTUS_URL into the shell when running docker compose later —
# compose prefers process env over `.env` and would break in-container Directus URL.
node directus/provision-tokens.mjs
docker compose up -d sendemail-web   # pick up tokens; no rebuild required for token-only changes
```

This creates **Public Reader** / **Preview Reader** policies (published-only vs draft+published), writes `DIRECTUS_READ_TOKEN` / `DIRECTUS_PREVIEW_TOKEN` into `.env`, and attaches a pages→`/api/revalidate` Flow.

After tokens (or anytime on a running instance):

```bash
export DIRECTUS_URL=http://127.0.0.1:8055
export DIRECTUS_ADMIN_EMAIL=...
export DIRECTUS_ADMIN_PASSWORD=...
node directus/harden-local.mjs
```

This adds Flow condition **Only when published** (`status = published` → then revalidate webhook) and grants **Editor Policy** CRUD on marketing collections (no schema/tokens). Reader policies are left unchanged.

### Roles (reference)

## 4b. Roles and static tokens (manual fallback)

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

Put values in host `.env` only. Restart web **without rebuild** to pick up token changes:

```bash
docker compose up -d sendemail-web
```

Verify: READ token REST must not return drafts; PREVIEW token can. Never commit tokens.

## 5. Publish → cache Flow (manual)

Create a Flow that runs **only when content becomes published** (not on draft save):

- Triggers: update on `pages`, `block_*`, `navigation`, `site_settings` (and junctions as needed)
- Filter / condition: resulting page `status = published` (or owning page published for blocks)
- Operation: Webhook `POST http://sendemail-web:8095/api/revalidate`
  - Header: `x-cms-revalidate-secret: <CMS_REVALIDATE_SECRET>`
  - Body example: `{ "tags": ["cms:page:pricing", "cms:sitemap"] }`
  - If slug unknown: `{ "tags": ["cms:sitemap", "cms:nav"] }` (empty `tags` is rejected)

## 6. Live Preview URL

In Directus page preview settings:

- Production: `https://www.sendemail.ai/api/preview?secret=<CMS_PREVIEW_SECRET>&slug={{slug}}&locale={{locale}}`
- Local: `http://127.0.0.1:8095/api/preview?secret=<CMS_PREVIEW_SECRET>&slug={{slug}}&locale={{locale}}`

## 7. Out of scope here

Auto-translate, GTM / Meta Pixel scripts, canvas editor, merging Directus users with `global_auth`, moving console/billing/keys into Directus.

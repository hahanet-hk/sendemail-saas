# SendEmail.ai — Email Delivery & DAG Automation Platform

Pre-verified email delivery engine with dual-stack SMTP routing, bounce/FBL circuit breakers, and BullMQ DAG workflow automation.

## 1. System Architecture
- **Frontend (`sendemail-web`)**: Next.js web console (`https://app.sendemail.ai`) and public marketing site (`https://www.sendemail.ai`)
- **Internal admin (`global-directus`)**: Independent Directus at `/home/docker-apps/directus`; internal URL `http://global-directus:8055`; admin UI bound to `127.0.0.1:8055` only. SuperAdmin manages marketing CMS, display currencies, non-secret ops settings, and billing ops (`saas_*` projections + `saas_ops_commands`). Customer Billing stays on `app.sendemail.ai`. Directus does not write `sendemail_saas` directly. Secrets stay in `.env`.
- **Backend API (`sendemail-api`)**: Node.js REST API (`127.0.0.1:8096`) handling authentication, beta invite guards, and campaign/transactional dispatch
- **Worker (`sendemail-worker`)**: BullMQ asynchronous job processor
- **Mail Engine (`php-site-03`)**: MailWizz core handling DKIM signing, transactional queues, and bounce/FBL processing
- **MTA (`Postfix`)**: Host-level dual-stack (IPv4 & IPv6) outbound delivery and local port `2525` bounce ingestion
- **Data Layer**: MariaDB & Redis (`directus_sendemail` for Directus; `sendemail_saas` for the app)

## 2. Quick Deployment
1. Copy the sanitized environment template and fill in **all** keys before starting services:
   ```bash
   cp .env.example .env
   ```
   Align every key from `.env.example` with the host `.env` — especially SSO (`SSO_HUB_SHARED_SECRET`), bounce (`BOUNCE_INGEST_SECRET`, `API_INTERNAL_URL`), Airwallex (`AIRWALLEX_API_KEY` / `AIRWALLEX_WEBHOOK_SECRET`), OAuth/Turnstile/Cloudflare/Telegram secrets, `SUPERADMIN_EMAILS`, channel/DKIM crypto (`CHANNEL_CREDENTIALS_KEY`, `DKIM_PRIVATE_KEY_SECRET`, `SETTINGS_MASTER_KEY`), and Directus keys (`DIRECTUS_URL=http://global-directus:8055`, `DIRECTUS_READ_TOKEN`, `DIRECTUS_PREVIEW_TOKEN`, `DIRECTUS_API_TOKEN`, `DIRECTUS_OPS_TOKEN`, `DIRECTUS_OPS_SECRET`, `CMS_REVALIDATE_SECRET`, `CMS_PREVIEW_SECRET`). Missing keys can break auth, ingest, billing, SuperAdmin gates, or www CMS reads. Directus server secrets stay in `/home/docker-apps/directus/.env`. Non-secret ops fields default to Directus `ops_settings`; leave the matching `.env` keys empty. Display prices come from Directus `supported_currencies`; checkout still uses `subscription_plans` / `TOPUP_PACKAGES`. Align those amounts before Airwallex go-live.
2. Build and start application services (recommended explicit list):
   ```bash
   docker compose up -d --build sendemail-web sendemail-api sendemail-worker smtp-bounce-receiver
   ```
   **Never** run `docker compose down -v` — it deletes volumes and data.

## 3. Operations & Beta Access Control
- **Beta Invite Guard (`BETA_INVITE_CODE`)**: Set `BETA_INVITE_CODE` in `.env` to restrict public sign-ups to invited testers without affecting existing admin or user logins. Leave empty and run `docker compose up -d sendemail-api` to open public registration.
- **Host Cron Schedules**: Managed via `/etc/cron.d/mailwizz-sendemail` (runs `send-campaigns`, `queue`, and `send-transactional-emails` every minute).
- **Mail Delivery Logs**:
  ```bash
  tail -f /var/log/mail.log
  ```

## 4. Documentation Index
- **[Architecture Context](docs/ARCHITECTURE_CONTEXT.md)**: Core platform design, invariants, and AI/engineer development rules.
- **[Directus internal admin](directus/README.md)**: Independent Directus bootstrap, currencies, ops_settings, tokens, and publish webhook.
- **[API Reference](docs/API_REFERENCE.md)**: HTTP contracts and Breaking notes.
- **[OpenAPI](docs/openapi.yaml)**: Machine-readable API schema.
- **[Roadmap](docs/ROADMAP_V4_2_PRODUCTION.md)**: v4.2 production batches and open follow-ups.
- **[Mail Infrastructure & Auth Handover](docs/MAIL_INFRA_HANDOVER.md)**: DNS/FCrDNS records, Postfix dual-stack configuration, Cloudflare Email Routing, cron jobs, and verification flows.
- `docs/refactor/` holds short-lived audit process notes and will be retired; do not treat it as lasting norms.

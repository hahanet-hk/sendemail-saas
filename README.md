# SendEmail.ai — Email Delivery & DAG Automation Platform

Pre-verified email delivery engine with dual-stack SMTP routing, bounce/FBL circuit breakers, and BullMQ DAG workflow automation.

## 1. System Architecture
- **Frontend (`sendemail-web`)**: Next.js — marketing site (`www`) + developer console (`https://app.sendemail.ai`)
- **Marketing CMS (`sendemail-directus`)**: Directus on `127.0.0.1:8055` only (SSH tunnel). Database `sendemail_cms`; uploads volume `sendemail_directus_uploads`
- **Backend API (`sendemail-api`)**: Node.js REST API (`127.0.0.1:8096`) handling authentication, beta invite guards, and campaign/transactional dispatch
- **Worker (`sendemail-worker`)**: BullMQ asynchronous job processor
- **Mail Engine (`php-site-03`)**: MailWizz core handling DKIM signing, transactional queues, and bounce/FBL processing
- **MTA (`Postfix`)**: Host-level dual-stack (IPv4 & IPv6) outbound delivery and local port `2525` bounce ingestion
- **Data Layer**: MariaDB (`sendemail_saas` + `sendemail_cms`) & Redis

## 2. Quick Deployment
1. Copy the sanitized environment template and fill in **all** keys before starting services:
   ```bash
   cp .env.example .env
   ```
   Align every key from `.env.example` with the host `.env` — especially SSO (`SSO_HUB_SHARED_SECRET`), bounce (`BOUNCE_INGEST_SECRET`, `API_INTERNAL_URL`), Airwallex (`AIRWALLEX_WEBHOOK_SECRET` / vault settings), `SUPERADMIN_EMAILS`, channel/DKIM crypto (`CHANNEL_CREDENTIALS_KEY`, `DKIM_PRIVATE_KEY_SECRET`, `SETTINGS_MASTER_KEY`), and Directus (`DIRECTUS_*`, `CMS_*` tokens/secrets). Missing keys can break auth, ingest, billing, SuperAdmin gates, or the marketing CMS.
2. Create `sendemail_cms` once (see `directus/create-db.sql.example` and `directus/README.md`), then build and start application services:
   ```bash
   docker compose up -d --build sendemail-web sendemail-api sendemail-worker smtp-bounce-receiver sendemail-directus
   ```
   **Never** run `docker compose down -v` — it deletes volumes and data (including Directus uploads).
3. Directus admin UI is **localhost-only** (`127.0.0.1:8055`). Do not publish it on a public hostname in this phase. Bootstrap schema/seed and tokens: `directus/README.md`.

## 3. Operations & Beta Access Control
- **Beta Invite Guard (`BETA_INVITE_CODE`)**: Set `BETA_INVITE_CODE` in `.env` to restrict public sign-ups to invited testers without affecting existing admin or user logins. Leave empty and run `docker compose up -d sendemail-api` to open public registration.
- **Host Cron Schedules**: Managed via `/etc/cron.d/mailwizz-sendemail` (runs `send-campaigns`, `queue`, and `send-transactional-emails` every minute).
- **Mail Delivery Logs**:
  ```bash
  tail -f /var/log/mail.log
  ```

## 4. Documentation Index
- **[Architecture Context](docs/ARCHITECTURE_CONTEXT.md)**: Core platform design, invariants, and AI/engineer development rules.
- **[API Reference](docs/API_REFERENCE.md)**: HTTP contracts and Breaking notes.
- **[OpenAPI](docs/openapi.yaml)**: Machine-readable API schema.
- **[Roadmap](docs/ROADMAP_V4_2_PRODUCTION.md)**: v4.2 production batches and open follow-ups.
- **[Mail Infrastructure & Auth Handover](docs/MAIL_INFRA_HANDOVER.md)**: DNS/FCrDNS records, Postfix dual-stack configuration, Cloudflare Email Routing, cron jobs, and verification flows.
- `docs/refactor/` holds short-lived audit process notes and will be retired; do not treat it as lasting norms.

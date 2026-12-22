#!/usr/bin/env node
/**
 * Ensure global_auth oauth tables + checkemail_web client with both redirect URIs.
 * Writes client secret once to ops/secrets/ (gitignored). Never prints the secret.
 *
 * Usage (from api/ or repo root with DB_* in env / .env loaded by process):
 *   node api/scripts/seed_oauth_client_checkemail.mjs
 *   node api/scripts/seed_oauth_client_checkemail.mjs --rotate-secret
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mysql from 'mysql2/promise';
import { mintClientSecret, parseRedirectUris } from '../domains/oauth/clients.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PKG_ROOT = path.resolve(__dirname, '..'); // api/ locally, /app in image
const REPO_ROOT = fs.existsSync(path.join(PKG_ROOT, '..', 'docker-compose.yml'))
  ? path.resolve(PKG_ROOT, '..')
  : PKG_ROOT;
const SQL_PATH = path.join(__dirname, '../sql/global_auth_oauth_gateway.sql');
const SECRETS_DIR =
  process.env.OAUTH_SECRETS_DIR || path.join(REPO_ROOT, 'ops', 'secrets');
const SECRET_FILE = path.join(SECRETS_DIR, 'checkemail-oauth-client.env');

const CLIENT_ID = 'checkemail_web';
const REDIRECTS = [
  'http://127.0.0.1:3001/auth/callback',
  'https://checkemail.ai/auth/callback',
];

function loadDotEnv() {
  const envPath = path.join(REPO_ROOT, '.env');
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    if (!line || line.startsWith('#')) continue;
    const i = line.indexOf('=');
    if (i < 0) continue;
    const k = line.slice(0, i).trim();
    let v = line.slice(i + 1);
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
      v = v.slice(1, -1);
    }
    if (process.env[k] === undefined) process.env[k] = v;
  }
}

async function tablesReady(pool) {
  const [rows] = await pool.query(
    `SELECT COUNT(*) AS c FROM information_schema.tables
     WHERE table_schema = 'global_auth'
       AND table_name IN ('oauth_clients', 'oauth_authorization_codes')`
  );
  return Number(rows[0]?.c || 0) >= 2;
}

async function applyMigration(pool, { skipDdl }) {
  if (skipDdl || (await tablesReady(pool))) {
    return { skipped: true };
  }
  const sql = fs.readFileSync(SQL_PATH, 'utf8');
  // mysql2 multi-statement: split on semicolons carefully enough for our DDL file
  const statements = sql
    .split(/;\s*\n/)
    .map((s) => s.trim())
    .filter((s) => s && !s.startsWith('--'));
  for (const stmt of statements) {
    await pool.query(stmt);
  }
  return { skipped: false };
}

function writeSecretFile({ clientId, secret, redirects, rotated }) {
  fs.mkdirSync(SECRETS_DIR, { recursive: true });
  const body = [
    `# Generated ${new Date().toISOString()} (Asia/Hong_Kong local machine clock may differ)`,
    `# DO NOT COMMIT. Used to inject checkemail SSO_* .env values.`,
    `SSO_AUTH_URL=https://auth.checkemail.ai`,
    `SSO_CLIENT_ID=${clientId}`,
    `SSO_CLIENT_SECRET=${secret}`,
    `# Production redirect (VPS checkemail):`,
    `# SSO_REDIRECT_URI=https://checkemail.ai/auth/callback`,
    `# Local redirect:`,
    `# SSO_REDIRECT_URI=http://127.0.0.1:3001/auth/callback`,
    `# Whitelist:`,
    ...redirects.map((u) => `# REDIRECT ${u}`),
    rotated ? '# rotated=yes' : '# rotated=no',
    '',
  ].join('\n');
  fs.writeFileSync(SECRET_FILE, body, { mode: 0o600 });
}

async function main() {
  loadDotEnv();
  const rotate = process.argv.includes('--rotate-secret');
  const skipDdl = process.argv.includes('--skip-ddl');
  const pool = mysql.createPool({
    host: process.env.DB_HOST || '127.0.0.1',
    port: Number(process.env.DB_PORT || 3307),
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || process.env.MYSQL_ROOT_PASSWORD,
    database: process.env.DB_NAME || 'sendemail_saas',
    multipleStatements: true,
    waitForConnections: true,
  });

  try {
    await applyMigration(pool, { skipDdl });

    const [existing] = await pool.query(
      `SELECT id, client_id, client_secret_hash, redirect_uris, status
       FROM global_auth.oauth_clients WHERE client_id = ? LIMIT 1`,
      [CLIENT_ID]
    );

    let secretRaw = null;
    if (!existing.length) {
      const minted = mintClientSecret();
      secretRaw = minted.raw;
      await pool.query(
        `INSERT INTO global_auth.oauth_clients
          (client_id, client_secret_hash, name, redirect_uris, status)
         VALUES (?, ?, ?, ?, 'active')`,
        [CLIENT_ID, minted.hash, 'CheckEmail Web', JSON.stringify(REDIRECTS)]
      );
      writeSecretFile({ clientId: CLIENT_ID, secret: secretRaw, redirects: REDIRECTS, rotated: true });
      console.log(JSON.stringify({
        ok: true,
        action: 'created',
        client_id: CLIENT_ID,
        redirects: REDIRECTS,
        secret_file: SECRET_FILE,
      }));
    } else {
      const current = parseRedirectUris(existing[0].redirect_uris);
      const merged = [...new Set([...current, ...REDIRECTS])];
      if (rotate) {
        const minted = mintClientSecret();
        secretRaw = minted.raw;
        await pool.query(
          `UPDATE global_auth.oauth_clients
           SET client_secret_hash = ?, redirect_uris = ?, status = 'active', name = ?
           WHERE client_id = ?`,
          [minted.hash, JSON.stringify(merged), 'CheckEmail Web', CLIENT_ID]
        );
        writeSecretFile({ clientId: CLIENT_ID, secret: secretRaw, redirects: merged, rotated: true });
        console.log(JSON.stringify({
          ok: true,
          action: 'rotated',
          client_id: CLIENT_ID,
          redirects: merged,
          secret_file: SECRET_FILE,
        }));
      } else {
        await pool.query(
          `UPDATE global_auth.oauth_clients
           SET redirect_uris = ?, status = 'active', name = ?
           WHERE client_id = ?`,
          [JSON.stringify(merged), 'CheckEmail Web', CLIENT_ID]
        );
        const hasSecretFile = fs.existsSync(SECRET_FILE);
        console.log(JSON.stringify({
          ok: true,
          action: 'updated_redirects',
          client_id: CLIENT_ID,
          redirects: merged,
          secret_file: hasSecretFile ? SECRET_FILE : null,
          note: hasSecretFile
            ? 'secret file kept (use --rotate-secret to mint new)'
            : 'no secret file; re-run with --rotate-secret to mint',
        }));
      }
    }

    // Whitelist report (no secrets)
    const [rows] = await pool.query(
      `SELECT redirect_uris FROM global_auth.oauth_clients WHERE client_id = ? LIMIT 1`,
      [CLIENT_ID]
    );
    const uris = parseRedirectUris(rows[0]?.redirect_uris);
    console.log(JSON.stringify({
      whitelist: {
        'http://127.0.0.1:3001/auth/callback': uris.includes('http://127.0.0.1:3001/auth/callback')
          ? 'present'
          : 'absent',
        'https://checkemail.ai/auth/callback': uris.includes('https://checkemail.ai/auth/callback')
          ? 'present'
          : 'absent',
      },
    }));
  } finally {
    await pool.end();
  }
}

main().catch((e) => {
  console.error(JSON.stringify({ ok: false, error: e.message }));
  process.exit(1);
});

#!/usr/bin/env node
/**
 * Idempotent copy of MariaDB supported_currencies + cms_locales into Directus.
 * Requires DIRECTUS_URL and Directus admin credentials.
 * MariaDB: DB_HOST/DB_PORT/DB_USER/DB_PASSWORD/DB_NAME (or MYSQL_*).
 * Does not print secrets, tokens, or passwords.
 */
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const require = createRequire(join(__dirname, '../api/package.json'));
const mysql = require('mysql2/promise');

const BASE = (process.env.DIRECTUS_URL || 'http://127.0.0.1:8055').replace(/\/$/, '');
const EMAIL = process.env.DIRECTUS_ADMIN_EMAIL || process.env.ADMIN_EMAIL;
const PASSWORD = process.env.DIRECTUS_ADMIN_PASSWORD || process.env.ADMIN_PASSWORD;

if (!EMAIL || !PASSWORD) {
  console.error('Set DIRECTUS_ADMIN_EMAIL/DIRECTUS_ADMIN_PASSWORD or ADMIN_EMAIL/ADMIN_PASSWORD');
  process.exit(1);
}

function dbConfig() {
  const host = process.env.DB_HOST || process.env.MYSQL_HOST;
  const user = process.env.DB_USER || process.env.MYSQL_USER;
  const password = process.env.DB_PASSWORD || process.env.MYSQL_PASSWORD;
  const database = process.env.DB_NAME || process.env.MYSQL_DATABASE || 'sendemail_saas';
  const port = Number(process.env.DB_PORT || process.env.MYSQL_PORT || 3306);
  if (!host || !user || password === undefined || password === '') {
    throw new Error('Set DB_HOST, DB_USER, DB_PASSWORD (and DB_NAME) to read MariaDB');
  }
  return { host, user, password, database, port };
}

async function req(method, path, { token, body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text };
  }
  if (!res.ok) {
    const msg = data?.errors?.[0]?.message || data?.message || text || res.statusText;
    const err = new Error(`${method} ${path} → ${res.status}: ${msg}`);
    err.status = res.status;
    throw err;
  }
  return data;
}

function parseJsonField(value) {
  if (value == null) return {};
  if (typeof value === 'object') return value;
  try {
    return JSON.parse(String(value));
  } catch {
    return {};
  }
}

async function upsertItem(token, collection, filterQuery, payload, pk) {
  const q = new URLSearchParams({
    filter: JSON.stringify(filterQuery),
    limit: '1',
    fields: pk,
  });
  const existing = await req('GET', `/items/${collection}?${q}`, { token });
  const key = existing?.data?.[0]?.[pk];
  if (key != null) {
    await req('PATCH', `/items/${collection}/${encodeURIComponent(key)}`, { token, body: payload });
    return 'updated';
  }
  await req('POST', `/items/${collection}`, { token, body: payload });
  return 'created';
}

async function main() {
  console.log(`Migrating currencies/locales into Directus at ${BASE}`);
  const login = await req('POST', '/auth/login', {
    body: { email: EMAIL, password: PASSWORD },
  });
  const token = login.data.access_token;

  const conn = await mysql.createConnection(dbConfig());
  try {
    const [currencyRows] = await conn.query(
      'SELECT currency_code, symbol, exchange_rate_to_usd, plan_prices, topup_prices, is_active FROM supported_currencies',
    );
    const [localeRows] = await conn.query(
      'SELECT locale_code, label, default_currency, is_active, sort_order FROM cms_locales',
    );

    if (!currencyRows.length) {
      throw new Error('MariaDB supported_currencies is empty; refusing to invent prices');
    }

    let currencyUpserts = 0;
    for (const row of currencyRows) {
      const payload = {
        currency_code: String(row.currency_code).toUpperCase(),
        symbol: row.symbol,
        exchange_rate_to_usd: Number(row.exchange_rate_to_usd),
        plan_prices: parseJsonField(row.plan_prices),
        topup_prices: parseJsonField(row.topup_prices),
        is_active: Boolean(Number(row.is_active)),
      };
      await upsertItem(
        token,
        'supported_currencies',
        { currency_code: { _eq: payload.currency_code } },
        payload,
        'currency_code',
      );
      currencyUpserts += 1;
    }

    let localeUpserts = 0;
    for (const row of localeRows) {
      const payload = {
        code: row.locale_code,
        name: row.label,
        default_currency: row.default_currency || 'USD',
        is_active: Boolean(Number(row.is_active)),
        sort_order: Number(row.sort_order) || 100,
      };
      const existing = await req(
        'GET',
        `/items/languages/${encodeURIComponent(payload.code)}?fields=code,direction`,
        { token },
      ).catch((e) => {
        if (e.status === 403 || e.status === 404) return null;
        throw e;
      });
      if (existing?.data?.code) {
        await req('PATCH', `/items/languages/${encodeURIComponent(payload.code)}`, {
          token,
          body: {
            name: payload.name,
            default_currency: payload.default_currency,
            is_active: payload.is_active,
            sort_order: payload.sort_order,
          },
        });
      } else {
        await req('POST', '/items/languages', {
          token,
          body: { ...payload, direction: 'ltr' },
        });
      }
      localeUpserts += 1;
    }

    console.log(`Upserted currencies=${currencyUpserts} locales=${localeUpserts}`);
  } finally {
    await conn.end();
  }
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});

/**
 * Runtime settings resolver.
 *
 * Secrets: .env first; old Vault only if env is empty (transitional).
 * Non-secret ops fields:
 *   1. Directus ops_settings if non-empty
 *   2. matching .env if Directus is empty
 *   3. old Vault last
 *
 * 預設以 Directus ops_settings 為準，.env 留空以免在 Directus 空白時誤用過期環境值。
 * Directus never stores secrets.
 */
import { fetchOpsSettings } from './directus_client.js';

export const SECRET_ENV_KEYS = {
  turnstile_secret_key: 'TURNSTILE_SECRET_KEY',
  google_client_id: 'GOOGLE_CLIENT_ID',
  google_client_secret: 'GOOGLE_CLIENT_SECRET',
  github_client_id: 'GITHUB_CLIENT_ID',
  github_client_secret: 'GITHUB_CLIENT_SECRET',
  airwallex_api_key: 'AIRWALLEX_API_KEY',
  airwallex_webhook_secret: 'AIRWALLEX_WEBHOOK_SECRET',
  cloudflare_api_token: 'CLOUDFLARE_API_TOKEN',
  ops_telegram_bot_token: 'OPS_TELEGRAM_BOT_TOKEN',
};

export const OPS_ENV_KEYS = {
  turnstile_site_key: 'TURNSTILE_SITE_KEY',
  cloudflare_zone_id: 'CLOUDFLARE_ZONE_ID',
  airwallex_client_id: 'AIRWALLEX_CLIENT_ID',
  airwallex_env: 'AIRWALLEX_ENV',
  airwallex_api_version: 'AIRWALLEX_API_VERSION',
  default_locale: 'DEFAULT_LOCALE',
  ops_telegram_chat_id: 'OPS_TELEGRAM_CHAT_ID',
};

const OPS_CACHE_TTL_MS = 30_000;
let opsCache = { at: 0, data: null };

function nonEmpty(value) {
  return value !== null && value !== undefined && String(value).trim() !== '';
}

export function resetRuntimeSettingsCache() {
  opsCache = { at: 0, data: null };
}

async function loadOpsSettings(fetcher) {
  const now = Date.now();
  if (opsCache.data && now - opsCache.at < OPS_CACHE_TTL_MS) return opsCache.data;
  try {
    const data = await fetcher();
    opsCache = { at: now, data: data || {} };
    return opsCache.data;
  } catch (err) {
    console.warn('[runtime_settings] Directus ops_settings read failed:', err.message);
    return opsCache.data || {};
  }
}

export async function getRuntimeSetting(settingKey, { vault = null, fetchOps = fetchOpsSettings } = {}) {
  if (OPS_ENV_KEYS[settingKey]) {
    const ops = await loadOpsSettings(fetchOps);
    if (nonEmpty(ops?.[settingKey])) return String(ops[settingKey]).trim();
    const envVal = process.env[OPS_ENV_KEYS[settingKey]];
    if (nonEmpty(envVal)) return String(envVal).trim();
    if (vault) {
      const fromVault = await vault.get(settingKey);
      if (nonEmpty(fromVault)) return fromVault;
    }
    return null;
  }

  const envName = SECRET_ENV_KEYS[settingKey];
  if (envName) {
    const envVal = process.env[envName];
    if (nonEmpty(envVal)) return String(envVal).trim();
  } else if (nonEmpty(process.env[settingKey])) {
    return String(process.env[settingKey]).trim();
  }

  if (vault) {
    const fromVault = await vault.get(settingKey);
    if (nonEmpty(fromVault)) return fromVault;
  }
  return null;
}

export async function getRuntimeSettings(keys, opts = {}) {
  const out = {};
  for (const key of keys) {
    out[key] = await getRuntimeSetting(key, opts);
  }
  return out;
}

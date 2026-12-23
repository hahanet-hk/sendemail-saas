import test from 'node:test';
import assert from 'node:assert/strict';
import { getRuntimeSetting, resetRuntimeSettingsCache } from './runtime_settings.js';

function vaultWith(map) {
  return {
    async get(key) {
      return Object.prototype.hasOwnProperty.call(map, key) ? map[key] : null;
    },
  };
}

test('ops field prefers Directus over env and vault', async () => {
  resetRuntimeSettingsCache();
  const prev = process.env.TURNSTILE_SITE_KEY;
  process.env.TURNSTILE_SITE_KEY = 'env-site-key';
  try {
    const value = await getRuntimeSetting('turnstile_site_key', {
      vault: vaultWith({ turnstile_site_key: 'vault-site-key' }),
      fetchOps: async () => ({ turnstile_site_key: 'directus-site-key' }),
    });
    assert.equal(value, 'directus-site-key');
  } finally {
    if (prev === undefined) delete process.env.TURNSTILE_SITE_KEY;
    else process.env.TURNSTILE_SITE_KEY = prev;
    resetRuntimeSettingsCache();
  }
});

test('ops field falls back to env when Directus is empty', async () => {
  resetRuntimeSettingsCache();
  const prev = process.env.CLOUDFLARE_ZONE_ID;
  process.env.CLOUDFLARE_ZONE_ID = 'env-zone';
  try {
    const value = await getRuntimeSetting('cloudflare_zone_id', {
      vault: vaultWith({ cloudflare_zone_id: 'vault-zone' }),
      fetchOps: async () => ({ cloudflare_zone_id: '' }),
    });
    assert.equal(value, 'env-zone');
  } finally {
    if (prev === undefined) delete process.env.CLOUDFLARE_ZONE_ID;
    else process.env.CLOUDFLARE_ZONE_ID = prev;
    resetRuntimeSettingsCache();
  }
});

test('ops field falls back to vault last', async () => {
  resetRuntimeSettingsCache();
  const prev = process.env.AIRWALLEX_CLIENT_ID;
  delete process.env.AIRWALLEX_CLIENT_ID;
  try {
    const value = await getRuntimeSetting('airwallex_client_id', {
      vault: vaultWith({ airwallex_client_id: 'vault-client' }),
      fetchOps: async () => ({ airwallex_client_id: null }),
    });
    assert.equal(value, 'vault-client');
  } finally {
    if (prev === undefined) delete process.env.AIRWALLEX_CLIENT_ID;
    else process.env.AIRWALLEX_CLIENT_ID = prev;
    resetRuntimeSettingsCache();
  }
});

test('secret prefers env over vault', async () => {
  resetRuntimeSettingsCache();
  const prev = process.env.TURNSTILE_SECRET_KEY;
  process.env.TURNSTILE_SECRET_KEY = 'env-secret';
  try {
    const value = await getRuntimeSetting('turnstile_secret_key', {
      vault: vaultWith({ turnstile_secret_key: 'vault-secret' }),
      fetchOps: async () => {
        throw new Error('secrets must not read Directus');
      },
    });
    assert.equal(value, 'env-secret');
  } finally {
    if (prev === undefined) delete process.env.TURNSTILE_SECRET_KEY;
    else process.env.TURNSTILE_SECRET_KEY = prev;
  }
});

test('secret falls back to vault when env empty', async () => {
  resetRuntimeSettingsCache();
  const prev = process.env.GOOGLE_CLIENT_SECRET;
  delete process.env.GOOGLE_CLIENT_SECRET;
  try {
    const value = await getRuntimeSetting('google_client_secret', {
      vault: vaultWith({ google_client_secret: 'vault-google-secret' }),
      fetchOps: async () => ({}),
    });
    assert.equal(value, 'vault-google-secret');
  } finally {
    if (prev === undefined) delete process.env.GOOGLE_CLIENT_SECRET;
    else process.env.GOOGLE_CLIENT_SECRET = prev;
  }
});

import test from "node:test";
import assert from "node:assert/strict";
import { encryptSecret, decryptSecret, SettingsVault } from "./settings_vault.js";

test("encryptSecret / decryptSecret round-trip", () => {
  const prev = process.env.SETTINGS_MASTER_KEY;
  process.env.SETTINGS_MASTER_KEY = "vault-test-master-key";
  try {
    const cipher = encryptSecret("super-secret-value");
    assert.match(cipher, /^v1:[0-9a-f]+:[0-9a-f]+:[0-9a-f]+$/);
    assert.equal(decryptSecret(cipher), "super-secret-value");
  } finally {
    if (prev === undefined) delete process.env.SETTINGS_MASTER_KEY;
    else process.env.SETTINGS_MASTER_KEY = prev;
  }
});

test("SettingsVault Redis cache stores ciphertext rows, not plaintext secrets", async () => {
  const prev = process.env.SETTINGS_MASTER_KEY;
  process.env.SETTINGS_MASTER_KEY = "vault-test-master-key";

  const cipher = encryptSecret("plain-api-key-should-not-hit-redis");
  assert.ok(cipher.startsWith("v1:"));

  const dbRows = [
    {
      setting_key: "oauth.client_secret",
      setting_group: "oauth",
      value_encrypted: cipher,
      is_secret: 1,
      updated_by: "admin@ex.com",
      updated_at: "2026-01-01T00:00:00.000Z"
    },
    {
      setting_key: "brand.name",
      setting_group: "brand",
      value_encrypted: "SendEmail",
      is_secret: 0,
      updated_by: "admin@ex.com",
      updated_at: "2026-01-01T00:00:00.000Z"
    }
  ];

  const redisStore = new Map();
  const redis = {
    async get(key) {
      return redisStore.has(key) ? redisStore.get(key) : null;
    },
    multi() {
      const ops = [];
      const api = {
        set(key, val) {
          ops.push(["set", key, val]);
          return api;
        },
        del(key) {
          ops.push(["del", key]);
          return api;
        },
        async exec() {
          for (const op of ops) {
            if (op[0] === "set") redisStore.set(op[1], op[2]);
            if (op[0] === "del") redisStore.delete(op[1]);
          }
          return [];
        }
      };
      return api;
    },
    async del(...keys) {
      for (const k of keys) redisStore.delete(k);
    },
    async set(key, val) {
      redisStore.set(key, val);
    }
  };

  const db = {
    async query(sql) {
      if (/FROM system_settings/i.test(sql)) return [dbRows];
      throw new Error(`Unexpected: ${sql}`);
    }
  };

  try {
    const vault = new SettingsVault(db, null);
    // Inject fake redis without constructing ioredis
    vault.redis = redis;

    const map1 = await vault.getAllDecryptedMap();
    assert.equal(map1["oauth.client_secret"].value, "plain-api-key-should-not-hit-redis");
    assert.equal(map1["brand.name"].value, "SendEmail");

    const cachedRaw = redisStore.get("sendemail:v42:system_settings_cipher");
    assert.ok(cachedRaw, "cipher cache key must be written");
    assert.equal(redisStore.has("sendemail:v42:system_settings_all"), false);

    assert.ok(!cachedRaw.includes("plain-api-key-should-not-hit-redis"));
    assert.ok(cachedRaw.includes("v1:"));

    // Second read should hit Redis; clear DB to prove it
    db.query = async () => {
      throw new Error("DB should not be hit on cache hit");
    };
    const map2 = await vault.getAllDecryptedMap();
    assert.equal(map2["oauth.client_secret"].value, "plain-api-key-should-not-hit-redis");
  } finally {
    if (prev === undefined) delete process.env.SETTINGS_MASTER_KEY;
    else process.env.SETTINGS_MASTER_KEY = prev;
  }
});

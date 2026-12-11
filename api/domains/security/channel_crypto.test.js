import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import {
  hasChannelCredentialsKey,
  resolveChannelKeyMaterial,
  encryptCreds,
  decryptCreds,
  hasDkimKeyMaterial,
  encryptDkimPrivateKey,
  decryptDkimPrivateKey,
} from "./channel_crypto.js";

function withEnv(overrides, fn) {
  const keys = Object.keys(overrides);
  const prev = {};
  for (const k of keys) {
    prev[k] = process.env[k];
    if (overrides[k] === undefined) delete process.env[k];
    else process.env[k] = overrides[k];
  }
  try {
    return fn();
  } finally {
    for (const k of keys) {
      if (prev[k] === undefined) delete process.env[k];
      else process.env[k] = prev[k];
    }
  }
}

test("channel key: prefers CHANNEL_CREDENTIALS_KEY over SETTINGS_MASTER_KEY / DB_PASSWORD", () => {
  withEnv(
    {
      CHANNEL_CREDENTIALS_KEY: "channel-key",
      SETTINGS_MASTER_KEY: "settings-key",
      DB_PASSWORD: "db-pass",
    },
    () => {
      assert.equal(hasChannelCredentialsKey(), true);
      const a = resolveChannelKeyMaterial();
      withEnv({ CHANNEL_CREDENTIALS_KEY: undefined }, () => {
        const b = resolveChannelKeyMaterial();
        assert.notDeepEqual(a, b);
      });
    }
  );
});

test("channel key: no hardcoded sendemail-secret; missing key throws", () => {
  withEnv(
    {
      CHANNEL_CREDENTIALS_KEY: undefined,
      SETTINGS_MASTER_KEY: undefined,
      DB_PASSWORD: undefined,
    },
    () => {
      assert.equal(hasChannelCredentialsKey(), false);
      assert.throws(() => resolveChannelKeyMaterial(), /CHANNEL_CREDENTIALS_KEY/);
      assert.throws(() => encryptCreds({ host: "smtp.example" }), (e) => e.code === "CHANNEL_CREDENTIALS_KEY_MISSING");
    }
  );
});

test("encryptCreds / decryptCreds round-trip (worker-compatible iv:tag:enc)", () => {
  withEnv(
    {
      CHANNEL_CREDENTIALS_KEY: "test-channel-creds-key",
      SETTINGS_MASTER_KEY: undefined,
      DB_PASSWORD: undefined,
    },
    () => {
      const cipher = encryptCreds({ user: "u", pass: "p" });
      assert.match(cipher, /^[0-9a-f]+:[0-9a-f]+:[0-9a-f]+$/);
      assert.equal(cipher.startsWith("v1:"), false);
      assert.deepEqual(decryptCreds(cipher), { user: "u", pass: "p" });
    }
  );
});

test("routes_channels source never hardcodes sendemail-secret", () => {
  const dir = dirname(fileURLToPath(import.meta.url));
  const src = readFileSync(join(dir, "../../routes_channels.js"), "utf8");
  assert.equal(src.includes("sendemail-secret"), false);
  assert.ok(src.includes("CHANNEL_CREDENTIALS_KEY_MISSING") || src.includes("hasChannelCredentialsKey"));
});

test("DKIM encrypt uses v1: prefix; legacy PEM decrypt passthrough", () => {
  withEnv(
    {
      DKIM_PRIVATE_KEY_SECRET: undefined,
      CHANNEL_CREDENTIALS_KEY: "dkim-via-channel-key",
      SETTINGS_MASTER_KEY: undefined,
      DB_PASSWORD: undefined,
    },
    () => {
      assert.equal(hasDkimKeyMaterial(), true);
      const pem = "-----BEGIN PRIVATE KEY-----\nMIIE\n-----END PRIVATE KEY-----\n";
      const cipher = encryptDkimPrivateKey(pem);
      assert.match(cipher, /^v1:[0-9a-f]+:[0-9a-f]+:[0-9a-f]+$/);
      assert.equal(decryptDkimPrivateKey(cipher), pem);
      assert.equal(decryptDkimPrivateKey(pem), pem);
    }
  );
});

test("DKIM prefers DKIM_PRIVATE_KEY_SECRET over channel key", () => {
  withEnv(
    {
      DKIM_PRIVATE_KEY_SECRET: "dkim-only-secret",
      CHANNEL_CREDENTIALS_KEY: "channel-key",
      SETTINGS_MASTER_KEY: undefined,
      DB_PASSWORD: undefined,
    },
    () => {
      const a = encryptDkimPrivateKey("pem-a");
      withEnv({ DKIM_PRIVATE_KEY_SECRET: undefined }, () => {
        assert.throws(() => decryptDkimPrivateKey(a));
      });
    }
  );
});

test("server.js gates legacy api_token behind ALLOW_LEGACY_API_TOKEN", () => {
  const dir = dirname(fileURLToPath(import.meta.url));
  const src = readFileSync(join(dir, "../../server.js"), "utf8");
  assert.ok(src.includes("ALLOW_LEGACY_API_TOKEN"));
  assert.ok(src.includes("DEPRECATED"));
  assert.ok(/ALLOW_LEGACY_API_TOKEN\s*===\s*['"]1['"]/.test(src));
});

test("routes_domains never SELECT * and encrypts DKIM private key", () => {
  const dir = dirname(fileURLToPath(import.meta.url));
  const src = readFileSync(join(dir, "../../routes_domains.js"), "utf8");
  assert.equal(/SELECT\s+\*\s+FROM\s+sending_domains/i.test(src), false);
  assert.ok(src.includes("encryptDkimPrivateKey"));
  assert.ok(src.includes("DOMAIN_SAFE_COLS") || !src.includes("dkim_private_key"));
  // Response mapping must not expose private key field to clients
  assert.equal(src.includes("dkim_private_key:"), false);
});

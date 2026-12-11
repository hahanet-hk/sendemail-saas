import crypto from "node:crypto";

const ALGO = "aes-256-gcm";

/**
 * Channel credentials key chain — must match worker/channel_dispatcher.js.
 * Never fall back to a hardcoded secret string.
 */
export function resolveChannelKeyMaterial() {
  const raw =
    process.env.CHANNEL_CREDENTIALS_KEY ||
    process.env.SETTINGS_MASTER_KEY ||
    process.env.DB_PASSWORD;
  if (!raw) {
    const err = new Error(
      "CHANNEL_CREDENTIALS_KEY (or SETTINGS_MASTER_KEY / DB_PASSWORD) is required to encrypt/decrypt channel credentials"
    );
    err.code = "CHANNEL_CREDENTIALS_KEY_MISSING";
    throw err;
  }
  return crypto.createHash("sha256").update(String(raw)).digest();
}

export function hasChannelCredentialsKey() {
  return !!(
    process.env.CHANNEL_CREDENTIALS_KEY ||
    process.env.SETTINGS_MASTER_KEY ||
    process.env.DB_PASSWORD
  );
}

/** Wire format: iv:tag:ciphertext (hex) — same as worker decryptCreds. */
export function encryptCreds(obj) {
  if (!obj) return null;
  const key = resolveChannelKeyMaterial();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(ALGO, key, iv);
  const enc = Buffer.concat([cipher.update(JSON.stringify(obj), "utf8"), cipher.final()]);
  return `${iv.toString("hex")}:${cipher.getAuthTag().toString("hex")}:${enc.toString("hex")}`;
}

export function decryptCreds(raw) {
  if (!raw) return {};
  const key = resolveChannelKeyMaterial();
  const [ivH, tagH, encH] = String(raw).split(":");
  const d = crypto.createDecipheriv(ALGO, key, Buffer.from(ivH, "hex"));
  d.setAuthTag(Buffer.from(tagH, "hex"));
  return JSON.parse(Buffer.concat([d.update(Buffer.from(encH, "hex")), d.final()]).toString("utf8"));
}

/**
 * DKIM private-key material: dedicated secret, else same chain as channels.
 */
export function resolveDkimKeyMaterial() {
  const raw =
    process.env.DKIM_PRIVATE_KEY_SECRET ||
    process.env.CHANNEL_CREDENTIALS_KEY ||
    process.env.SETTINGS_MASTER_KEY ||
    process.env.DB_PASSWORD;
  if (!raw) {
    const err = new Error(
      "DKIM_PRIVATE_KEY_SECRET (or CHANNEL_CREDENTIALS_KEY / SETTINGS_MASTER_KEY / DB_PASSWORD) is required to encrypt DKIM private keys"
    );
    err.code = "DKIM_KEY_MISSING";
    throw err;
  }
  return crypto.createHash("sha256").update(String(raw)).digest();
}

export function hasDkimKeyMaterial() {
  return !!(
    process.env.DKIM_PRIVATE_KEY_SECRET ||
    process.env.CHANNEL_CREDENTIALS_KEY ||
    process.env.SETTINGS_MASTER_KEY ||
    process.env.DB_PASSWORD
  );
}

/** Wire format: v1:iv:tag:ciphertext — distinguishes from legacy plaintext PEM. */
export function encryptDkimPrivateKey(pem) {
  if (pem === null || pem === undefined || pem === "") return null;
  const key = resolveDkimKeyMaterial();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(ALGO, key, iv);
  const encrypted = Buffer.concat([cipher.update(String(pem), "utf8"), cipher.final()]);
  return `v1:${iv.toString("hex")}:${cipher.getAuthTag().toString("hex")}:${encrypted.toString("hex")}`;
}

/**
 * Decrypt stored DKIM private key for internal worker / signing only.
 * Legacy rows without v1: prefix are treated as plaintext PEM.
 */
export function decryptDkimPrivateKey(stored) {
  if (!stored || typeof stored !== "string") return null;
  if (!stored.startsWith("v1:")) return stored;
  const parts = stored.split(":");
  if (parts.length !== 4) throw new Error("Invalid DKIM AES-256-GCM payload format");
  const [, ivHex, tagHex, dataHex] = parts;
  const key = resolveDkimKeyMaterial();
  const decipher = crypto.createDecipheriv(ALGO, key, Buffer.from(ivHex, "hex"));
  decipher.setAuthTag(Buffer.from(tagHex, "hex"));
  return Buffer.concat([decipher.update(Buffer.from(dataHex, "hex")), decipher.final()]).toString("utf8");
}

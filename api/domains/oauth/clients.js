import crypto from 'node:crypto';
import { sha256 } from '../../auth.js';

/**
 * @param {unknown} raw
 * @returns {string[]}
 */
export function parseRedirectUris(raw) {
  if (Array.isArray(raw)) return raw.map(String);
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed.map(String);
    } catch {
      return [];
    }
  }
  return [];
}

/**
 * @param {import('mysql2/promise').Pool} pool
 * @param {string} clientId
 */
export async function loadActiveClient(pool, clientId) {
  const id = String(clientId || '').trim();
  if (!id) return null;
  const [rows] = await pool.query(
    `SELECT client_id, client_secret_hash, name, redirect_uris, status
     FROM global_auth.oauth_clients
     WHERE client_id = ? AND status = 'active'
     LIMIT 1`,
    [id]
  );
  if (!rows.length) return null;
  const row = rows[0];
  return {
    client_id: row.client_id,
    client_secret_hash: row.client_secret_hash,
    name: row.name,
    redirect_uris: parseRedirectUris(row.redirect_uris),
    status: row.status,
  };
}

/**
 * @param {{ redirect_uris: string[] }} client
 * @param {string} redirectUri
 */
export function isRedirectAllowed(client, redirectUri) {
  const uri = String(redirectUri || '');
  return client.redirect_uris.includes(uri);
}

/**
 * @param {{ client_secret_hash: string }} client
 * @param {string} secret
 */
export function verifyClientSecret(client, secret) {
  const raw = String(secret || '');
  if (!raw || !client?.client_secret_hash) return false;
  const hash = sha256(raw);
  const a = Buffer.from(hash);
  const b = Buffer.from(String(client.client_secret_hash));
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * Generate a new client secret (raw + hash). Caller stores hash only.
 */
export function mintClientSecret() {
  const raw = crypto.randomBytes(32).toString('hex');
  return { raw, hash: sha256(raw) };
}

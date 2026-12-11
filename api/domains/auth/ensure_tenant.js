import crypto from 'node:crypto';
import { generateApiKey } from '../../auth.js';
import {
  DEFAULT_CREDIT_BALANCE,
  DEFAULT_MONTHLY_QUOTA,
  DEFAULT_API_KEY_SCOPES,
} from './constants.js';

const EMAIL_MAX = 190;
const ER_DUP_ENTRY = 1062;

/**
 * Build a unique workspace email when the user's email is already taken
 * by another tenant. Uses plus-addressing: local+u{userId}@domain.
 * Never reuses / steals another tenant's row.
 */
export function uniqueWorkspaceEmail(email, userId) {
  const raw = String(email || '').trim().toLowerCase();
  const at = raw.lastIndexOf('@');
  const uid = String(userId);
  if (at < 1) {
    const fallback = `u${uid}@workspace.local`;
    return fallback.slice(0, EMAIL_MAX);
  }
  const local = raw.slice(0, at);
  const domain = raw.slice(at + 1);
  const suffix = `+u${uid}`;
  const maxLocal = EMAIL_MAX - domain.length - 1 - suffix.length;
  const truncated = local.slice(0, Math.max(1, maxLocal));
  return `${truncated}${suffix}@${domain}`;
}

async function pickWorkspaceEmail(db, user) {
  const preferred = String(user.email || '').trim().toLowerCase();
  const [hit] = await db.query(
    'SELECT id FROM sendemail_saas.tenants WHERE email = ? LIMIT 1',
    [preferred]
  );
  if (!hit.length) return preferred;
  return uniqueWorkspaceEmail(preferred, user.id);
}

async function insertTenantAndKey(db, user, workspaceEmail) {
  const name = (user.full_name || String(user.email || '').split('@')[0] || 'User') + "'s Workspace";
  const tok = 'se_live_' + crypto.randomBytes(24).toString('hex');
  const [ins] = await db.query(
    `INSERT INTO sendemail_saas.tenants
      (owner_user_id, name, email, api_token, credit_balance, monthly_quota, used_quota, status)
     VALUES (?, ?, ?, ?, ?, ?, 0, "active")`,
    [user.id, name, workspaceEmail, tok, DEFAULT_CREDIT_BALANCE, DEFAULT_MONTHLY_QUOTA]
  );
  const k = generateApiKey('live');
  await db.query(
    `INSERT INTO sendemail_saas.api_keys
      (tenant_id, name, key_prefix, key_hash, environment, scopes)
     VALUES (?, "Default Live Key", ?, ?, "live", ?)`,
    [ins.insertId, k.prefix, k.hash, JSON.stringify([...DEFAULT_API_KEY_SCOPES])]
  );
  const [rows] = await db.query(
    'SELECT * FROM sendemail_saas.tenants WHERE id = ? LIMIT 1',
    [ins.insertId]
  );
  return rows[0];
}

/**
 * Resolve or create the workspace owned by this user.
 *
 * Semantics:
 * - Prefer existing tenant where owner_user_id = user.id.
 * - Never UPDATE owner_user_id based on email match (no workspace takeover).
 * - If no owned tenant: INSERT a new one. When tenants.email UNIQUE would
 *   collide, use uniqueWorkspaceEmail (local+u{id}@domain).
 *
 * @param {import('mysql2/promise').Pool|import('mysql2/promise').PoolConnection} db
 * @param {{ id: number, email: string, full_name?: string|null }} user
 * @param {{ externalTxn?: boolean }} [opts] externalTxn=true: caller owns BEGIN/COMMIT
 */
export async function ensureTenant(db, user, opts = {}) {
  const [owned] = await db.query(
    'SELECT * FROM sendemail_saas.tenants WHERE owner_user_id = ? LIMIT 1',
    [user.id]
  );
  if (owned.length) return owned[0];

  if (opts.externalTxn) {
    return createNewTenant(db, user);
  }

  const conn = typeof db.getConnection === 'function' ? await db.getConnection() : db;
  const release = typeof db.getConnection === 'function';
  try {
    if (typeof conn.beginTransaction === 'function') await conn.beginTransaction();
    const [again] = await conn.query(
      'SELECT * FROM sendemail_saas.tenants WHERE owner_user_id = ? LIMIT 1',
      [user.id]
    );
    if (again.length) {
      if (typeof conn.commit === 'function') await conn.commit();
      return again[0];
    }
    const tenant = await createNewTenant(conn, user);
    if (typeof conn.commit === 'function') await conn.commit();
    return tenant;
  } catch (err) {
    if (typeof conn.rollback === 'function') await conn.rollback();
    throw err;
  } finally {
    if (release) conn.release();
  }
}

async function createNewTenant(db, user) {
  let workspaceEmail = await pickWorkspaceEmail(db, user);
  try {
    return await insertTenantAndKey(db, user, workspaceEmail);
  } catch (err) {
    // Race on UNIQUE(email): fall back to plus-addressed variant once.
    if (err?.errno === ER_DUP_ENTRY || Number(err?.code) === ER_DUP_ENTRY) {
      workspaceEmail = uniqueWorkspaceEmail(user.email, user.id);
      return insertTenantAndKey(db, user, workspaceEmail);
    }
    throw err;
  }
}

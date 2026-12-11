import crypto from 'node:crypto';
import { hashPassword } from '../../auth.js';
import { ensureTenant } from './ensure_tenant.js';
import { insertSession } from './session.js';

/**
 * Atomic register: users → tenant → api_keys → session.
 * On any failure, rolls back all writes on this connection.
 *
 * @returns {{ user: object, tenant: object, sessionToken: string }}
 */
export async function registerAccount(pool, { email, password, fullName }, req) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const uuid = crypto.randomUUID();
    const [u] = await conn.query(
      `INSERT INTO global_auth.users
        (uuid, email, password_hash, full_name, status)
       VALUES (?, ?, ?, ?, "active")`,
      [uuid, email, hashPassword(password), fullName || null]
    );
    const user = { id: u.insertId, uuid, email, full_name: fullName || null };
    const tenant = await ensureTenant(conn, user, { externalTxn: true });
    const sessionToken = await insertSession(conn, user.id, req);

    await conn.commit();
    return { user, tenant, sessionToken };
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

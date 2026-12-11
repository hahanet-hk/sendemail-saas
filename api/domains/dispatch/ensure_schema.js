/**
 * Temporary schema bootstrap for dispatch idempotency.
 * Phase 5: migrate CREATE TABLE IF NOT EXISTS into formal migrations; remove call sites.
 */

let ensured = false;

export async function ensureDispatchIdempotencyTable(pool) {
  if (ensured) return;
  await pool.query(`
    CREATE TABLE IF NOT EXISTS dispatch_idempotency (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      tenant_id BIGINT UNSIGNED NOT NULL,
      idempotency_key VARCHAR(191) NOT NULL,
      dispatch_uid VARCHAR(64) NOT NULL,
      response_json JSON NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_tenant_idem_key (tenant_id, idempotency_key),
      KEY idx_created_at (created_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);
  ensured = true;
}

/** Test helper: allow re-running ensure against a fresh mock. */
export function resetDispatchSchemaFlag() {
  ensured = false;
}

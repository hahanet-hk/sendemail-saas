/** Field whitelist for Directus saas_* projections. Never SELECT *. */

export const TENANT_PROJECTION_COLUMNS = [
  "id",
  "name",
  "email",
  "status",
  "plan_tier",
  "billing_currency",
  "monthly_quota",
  "used_quota",
  "credit_balance",
  "reputation_score",
  "hourly_limit",
  "sending_frozen_at",
  "freeze_reason",
  "created_at",
];

export const TENANT_SECRET_COLUMNS = [
  "api_token",
  "mw_api_key",
  "mw_customer_uid",
  "owner_user_id",
];

export const AUDIT_PROJECTION_COLUMNS = [
  "id",
  "actor_email",
  "target_tenant_id",
  "action",
  "details",
  "created_at",
];

export const QUOTA_RESET_PROJECTION_COLUMNS = [
  "id",
  "cycle_key",
  "tenants_reset_count",
  "total_quota_cleared",
  "executed_at",
];

const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;

export function tenantProjectionSql() {
  return `SELECT ${TENANT_PROJECTION_COLUMNS.join(", ")} FROM tenants ORDER BY id ASC`;
}

export function kpiProjectionSql() {
  return `
    SELECT
      (SELECT COUNT(*) FROM tenants) AS total_tenants,
      (SELECT COUNT(*) FROM tenants WHERE sending_frozen_at IS NOT NULL) AS frozen_tenants,
      (SELECT COALESCE(SUM(recipient_count),0) FROM email_dispatches) AS total_emails_dispatched,
      (SELECT COALESCE(SUM(amount),0) FROM billing_orders WHERE status='paid') AS gross_revenue_paid
  `;
}

export function auditProjectionSql() {
  return `SELECT ${AUDIT_PROJECTION_COLUMNS.join(", ")} FROM superadmin_audit_logs ORDER BY id DESC LIMIT 200`;
}

export function quotaResetProjectionSql() {
  return `SELECT ${QUOTA_RESET_PROJECTION_COLUMNS.join(", ")}, details_json FROM quota_reset_logs ORDER BY cycle_key DESC LIMIT 48`;
}

export function redactEmails(value) {
  if (value == null) return value;
  if (typeof value === "string") return value.replace(EMAIL_RE, "[redacted-email]");
  if (Array.isArray(value)) return value.map((item) => redactEmails(item));
  if (typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = redactEmails(v);
    return out;
  }
  return value;
}

export function projectQuotaResetRow(row) {
  let details = row?.details_json ?? null;
  if (typeof details === "string") {
    try {
      details = JSON.parse(details);
    } catch {
      details = { raw: details };
    }
  }
  const redacted = redactEmails(details);
  return {
    id: row.id,
    cycle_key: row.cycle_key,
    tenants_reset_count: row.tenants_reset_count,
    total_quota_cleared: row.total_quota_cleared,
    executed_at: row.executed_at,
    details_redacted: redacted == null ? null : JSON.stringify(redacted),
  };
}

export function assertNoSecretKeys(row) {
  if (!row || typeof row !== "object") return;
  for (const key of TENANT_SECRET_COLUMNS) {
    if (Object.prototype.hasOwnProperty.call(row, key)) {
      throw new Error(`SECRET_COLUMN_LEAK:${key}`);
    }
  }
  if (Object.prototype.hasOwnProperty.call(row, "provider_intent_id")) {
    throw new Error("SECRET_COLUMN_LEAK:provider_intent_id");
  }
}

export function projectTenantRow(row) {
  const out = {};
  for (const col of TENANT_PROJECTION_COLUMNS) {
    if (Object.prototype.hasOwnProperty.call(row, col)) out[col] = row[col];
  }
  assertNoSecretKeys(out);
  return out;
}

export async function loadProjectionSnapshot(pool) {
  const [[kpis]] = await pool.query(kpiProjectionSql());
  const [tenants] = await pool.query(tenantProjectionSql());
  const [audits] = await pool.query(auditProjectionSql());
  const [quotaLogs] = await pool.query(quotaResetProjectionSql());
  const projectedTenants = (tenants || []).map(projectTenantRow);
  for (const row of projectedTenants) assertNoSecretKeys(row);
  return {
    kpis: {
      id: 1,
      total_tenants: Number(kpis?.total_tenants || 0),
      frozen_tenants: Number(kpis?.frozen_tenants || 0),
      total_emails_dispatched: Number(kpis?.total_emails_dispatched || 0),
      gross_revenue_paid: Number(kpis?.gross_revenue_paid || 0),
      synced_at: new Date().toISOString(),
    },
    tenants: projectedTenants,
    audits: audits || [],
    quota_reset_logs: (quotaLogs || []).map(projectQuotaResetRow),
  };
}

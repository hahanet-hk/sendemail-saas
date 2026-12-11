/**
 * Synced from api/domains/billing/quota.js (reserveMonthlyQuota / refundMonthlyQuota core SQL).
 * Worker runs in a separate Docker image and cannot import api/; keep SQL semantics aligned manually.
 * Webhook side-effects from the API copy are omitted here (worker has no routes_webhooks).
 */

const alertThrottle = new Map();
function shouldEmitAlert(tenantId, key, ttlMs = 300000) {
  const k = `${tenantId}:${key}`;
  const now = Date.now();
  const prev = alertThrottle.get(k) || 0;
  if (now - prev < ttlMs) return false;
  alertThrottle.set(k, now);
  return true;
}

export async function reserveMonthlyQuota(pool, tenantId, count) {
  const n = Math.max(1, Number(count || 0));
  const [[before]] = await pool.query(
    "SELECT monthly_quota, used_quota FROM tenants WHERE id=? LIMIT 1",
    [tenantId]
  );
  if (!before) return { ok: false, error: "TENANT_NOT_FOUND" };

  const [upd] = await pool.query(
    "UPDATE tenants SET used_quota = used_quota + ? WHERE id=? AND status='active' AND (used_quota + ?) <= monthly_quota",
    [n, tenantId, n]
  );

  if (!upd.affectedRows) {
    // Throttle log noise; API emits quota.exceeded webhooks here.
    if (shouldEmitAlert(tenantId, `quota_exceeded_${before.monthly_quota}`)) {
      console.warn(
        `[quota] QUOTA_EXCEEDED tenant=${tenantId} used=${before.used_quota} monthly=${before.monthly_quota} attempted=${n}`
      );
    }
    return {
      ok: false,
      error: "QUOTA_EXCEEDED",
      used_quota: Number(before.used_quota),
      monthly_quota: Number(before.monthly_quota),
      remaining: Math.max(0, Number(before.monthly_quota) - Number(before.used_quota))
    };
  }

  const total = Number(before.monthly_quota) || 1;
  const prevUsed = Number(before.used_quota);
  const newUsed = prevUsed + n;
  return { ok: true, used_quota: newUsed, monthly_quota: total, remaining: Math.max(0, total - newUsed) };
}

export async function refundMonthlyQuota(pool, tenantId, count) {
  const n = Math.max(1, Number(count || 0));
  await pool.query(
    "UPDATE tenants SET used_quota = GREATEST(0, CAST(used_quota AS SIGNED) - ?) WHERE id=?",
    [n, tenantId]
  ).catch((err) => {
    console.error(`[quota] refundMonthlyQuota failed tenant=${tenantId} n=${n}:`, err.message);
  });
}

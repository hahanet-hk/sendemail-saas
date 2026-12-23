import crypto from "node:crypto";
import { getRuntimeSetting } from "../../lib/runtime_settings.js";

/**
 * Circuit-breaker thresholds (24h sliding window).
 * Defaults match historical hard-coded values: denom≥5, hard>5%, complaint>0.1%.
 */
export function getCircuitThresholds() {
  const minDenom = Math.max(1, Number(process.env.CIRCUIT_MIN_DENOM || 5));
  // Percent of evaluated sends that are hard bounces (e.g. 5 = 5%).
  const hardRatePct = Number(process.env.CIRCUIT_HARD_RATE || 5);
  // Percent of evaluated sends that are complaints (e.g. 0.1 = 0.1%).
  const complaintRatePct = Number(process.env.CIRCUIT_COMPLAINT_RATE || 0.1);
  return {
    minDenom: Number.isFinite(minDenom) ? minDenom : 5,
    hardRatePct: Number.isFinite(hardRatePct) ? hardRatePct : 5,
    complaintRatePct: Number.isFinite(complaintRatePct) ? complaintRatePct : 0.1
  };
}

export async function notifyOpsChannels(alert) {
  const sent = [];
  const text = `[SendEmail.ai Ops Alert] ${alert.severity.toUpperCase()} - ${alert.summary} (Tenant #${alert.tenant_id})`;
  if (process.env.OPS_SLACK_WEBHOOK_URL) {
    await fetch(process.env.OPS_SLACK_WEBHOOK_URL, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text })
    }).then(() => sent.push("slack")).catch(() => {});
  }
  const telegramToken = await getRuntimeSetting("ops_telegram_bot_token");
  const telegramChatId = await getRuntimeSetting("ops_telegram_chat_id");
  if (telegramToken && telegramChatId) {
    await fetch(`https://api.telegram.org/bot${telegramToken}/sendMessage`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: telegramChatId, text })
    }).then(() => sent.push("telegram")).catch(() => {});
  }
  return sent.length ? sent.join(",") : "dashboard_only";
}

/** Read-only metrics; never freezes tenants or writes alerts. */
export async function getCircuitHealth(db, tenantId) {
  const metrics = await computeCircuitMetrics(db, tenantId);
  return { ...metrics, circuit_breaker_triggered: metrics.triggered };
}

async function computeCircuitMetrics(db, tenantId) {
  const thresholds = getCircuitThresholds();
  const [[sentRow]] = await db.query(
    "SELECT COUNT(*) AS cnt FROM email_dispatches WHERE tenant_id=? AND created_at >= DATE_SUB(NOW(), INTERVAL 24 HOUR)",
    [tenantId]
  );
  const [[bRow]] = await db.query(
    "SELECT SUM(bounce_type='hard') AS hard_cnt, SUM(bounce_type='soft') AS soft_cnt, SUM(bounce_type='complaint') AS comp_cnt FROM bounce_events WHERE tenant_id=? AND created_at >= DATE_SUB(NOW(), INTERVAL 24 HOUR)",
    [tenantId]
  );
  const hardCnt = Number(bRow?.hard_cnt || 0);
  const softCnt = Number(bRow?.soft_cnt || 0);
  const compCnt = Number(bRow?.comp_cnt || 0);
  const denom = Math.max(Number(sentRow?.cnt || 0), hardCnt + softCnt + compCnt, 1);
  const hardRate = Number(((hardCnt / denom) * 100).toFixed(2));
  const compRate = Number(((compCnt / denom) * 100).toFixed(3));
  const triggered =
    (denom >= thresholds.minDenom && hardRate > thresholds.hardRatePct) ||
    (compCnt >= 1 && compRate > thresholds.complaintRatePct);

  return {
    window: "24h",
    total_evaluated: denom,
    hard_bounces: hardCnt,
    soft_bounces: softCnt,
    complaints: compCnt,
    hard_rate_pct: hardRate,
    complaint_rate_pct: compRate,
    triggered,
    thresholds
  };
}

/**
 * Evaluate + optionally freeze tenant / insert ops_alerts.
 * Safe to call with a transactional connection so freeze runs in the same txn as ingest.
 * External ops notify is deferred via returned `pendingNotify` (call after commit).
 */
export async function evaluateCircuitBreaker(db, tenantId) {
  const metrics = await computeCircuitMetrics(db, tenantId);
  const {
    triggered, thresholds, hard_rate_pct: hardRate, complaint_rate_pct: compRate,
    total_evaluated: denom, hard_bounces: hardCnt, soft_bounces: softCnt, complaints: compCnt
  } = metrics;

  let pendingNotify = null;

  if (triggered) {
    const reason = compRate > thresholds.complaintRatePct
      ? `垃圾信投訴率達 ${compRate}%（超過 ${thresholds.complaintRatePct}% 熔斷閾值）`
      : `硬退信率達 ${hardRate}%（超過 ${thresholds.hardRatePct}% 熔斷閾值）`;
    await db.query(
      "UPDATE tenants SET sending_frozen_at = COALESCE(sending_frozen_at, NOW()), freeze_reason = ? WHERE id = ?",
      [reason, tenantId]
    );
    const [[existing]] = await db.query(
      "SELECT id FROM ops_alerts WHERE tenant_id=? AND alert_type='circuit_breaker' AND resolution='pending' LIMIT 1",
      [tenantId]
    );
    if (!existing) {
      const alertUid = "alt_" + crypto.randomBytes(10).toString("hex");
      const alertMetrics = {
        window: "24h",
        total_evaluated: denom,
        hard_bounces: hardCnt,
        complaints: compCnt,
        hard_rate_pct: hardRate,
        complaint_rate_pct: compRate
      };
      // Placeholder channel; real notify runs after commit via pendingNotify.
      await db.query(
        "INSERT INTO ops_alerts (alert_uid, tenant_id, alert_type, severity, summary, metrics, notified_channels) VALUES (?,?,?,?,?,?,?)",
        [alertUid, tenantId, "circuit_breaker", "critical", reason, JSON.stringify(alertMetrics), "pending"]
      );
      pendingNotify = { alert_uid: alertUid, tenant_id: tenantId, severity: "critical", summary: reason };
    }
  }

  return {
    window: "24h",
    total_evaluated: denom,
    hard_bounces: hardCnt,
    soft_bounces: softCnt,
    complaints: compCnt,
    hard_rate_pct: hardRate,
    complaint_rate_pct: compRate,
    circuit_breaker_triggered: triggered,
    pendingNotify
  };
}

/** Fire ops notify after txn commit; best-effort update of notified_channels. */
export async function flushCircuitNotify(db, pendingNotify) {
  if (!pendingNotify) return;
  const channels = await notifyOpsChannels(pendingNotify);
  if (db && pendingNotify.alert_uid) {
    await db.query(
      "UPDATE ops_alerts SET notified_channels=? WHERE alert_uid=?",
      [channels, pendingNotify.alert_uid]
    ).catch(() => {});
  }
}

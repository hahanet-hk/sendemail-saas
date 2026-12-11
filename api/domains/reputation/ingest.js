import crypto from "node:crypto";
import { evaluateCircuitBreaker, flushCircuitNotify } from "./circuit.js";

const RSPAMD_URL = process.env.RSPAMD_URL || "http://sendemail-rspamd:11334";

export function classifyBounce(smtpCode, explicitType) {
  if (explicitType === "complaint") return "complaint";
  if (explicitType === "hard" || explicitType === "soft") return explicitType;
  const code = String(smtpCode || "").trim();
  if (/^5\./.test(code) || /^5\d\d/.test(code)) return "hard";
  return "soft";
}

/**
 * Multi-table bounce ingest in a single connection transaction:
 * suppressions + reputation_score + bounce_events + circuit evaluation (freeze/ops_alerts).
 * On any failure: rollback. Ops notify + Rspamd learnspam run only after commit.
 */
export async function ingestBounceEvent(pool, {
  tenantId,
  email,
  source,
  bounceType,
  smtpCode,
  diagnosticMessage,
  dispatchUid,
  rawMessage
}) {
  const src = ["verp_dsn", "gmail_api", "isp_fbl"].includes(source) ? source : "verp_dsn";
  const bType = classifyBounce(smtpCode, bounceType);
  const eventUid = "bnc_" + crypto.randomBytes(10).toString("hex");
  let suppressed = 0;
  let retryCount = 0;
  let nextRetryAt = null;
  let pendingNotify = null;
  let learnSpam = false;

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    if (bType === "hard" || bType === "complaint") {
      suppressed = 1;
      const reason = bType === "complaint" ? "complaint" : "hard_bounce";
      await conn.query(
        "INSERT IGNORE INTO suppressions (tenant_id, email, reason, diagnostic_code, source_message_id) VALUES (?,?,?,?,?)",
        [tenantId, email, reason, String(diagnosticMessage || smtpCode || bType).slice(0, 500), dispatchUid]
      );
      const penalty = bType === "complaint" ? 15 : 3;
      await conn.query(
        "UPDATE tenants SET reputation_score = GREATEST(0, reputation_score - ?) WHERE id=?",
        [penalty, tenantId]
      );
      if (bType === "complaint" && rawMessage) learnSpam = true;
    } else {
      // Soft bounce: 72h exponential backoff (1st +4h, 2nd +24h; 3rd → suppress).
      const [[prev]] = await conn.query(
        "SELECT COUNT(*) AS cnt FROM bounce_events WHERE tenant_id=? AND recipient_email=? AND bounce_type='soft' AND created_at >= DATE_SUB(NOW(), INTERVAL 72 HOUR)",
        [tenantId, email]
      );
      retryCount = Number(prev?.cnt || 0) + 1;
      if (retryCount >= 3) {
        suppressed = 1;
        await conn.query(
          "INSERT IGNORE INTO suppressions (tenant_id, email, reason, diagnostic_code, source_message_id) VALUES (?,?,?,?,?)",
          [tenantId, email, "hard_bounce", `Soft bounce exhausted 3 retries within 72h: ${smtpCode || ""}`, dispatchUid]
        );
        await conn.query(
          "UPDATE tenants SET reputation_score = GREATEST(0, reputation_score - 2) WHERE id=?",
          [tenantId]
        );
      } else {
        const delayHours = retryCount === 1 ? 4 : 24;
        nextRetryAt = new Date(Date.now() + delayHours * 3600 * 1000);
      }
    }

    await conn.query(
      "INSERT INTO bounce_events (event_uid, tenant_id, dispatch_uid, recipient_email, source, bounce_type, smtp_code, diagnostic_message, retry_count, next_retry_at, suppressed) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
      [eventUid, tenantId, dispatchUid, email, src, bType, smtpCode || null, diagnosticMessage || null, retryCount, nextRetryAt, suppressed]
    );

    const health = await evaluateCircuitBreaker(conn, tenantId);
    pendingNotify = health.pendingNotify || null;
    delete health.pendingNotify;

    await conn.commit();

    // Side effects after successful commit only.
    if (pendingNotify) {
      flushCircuitNotify(pool, pendingNotify).catch(() => {});
    }
    if (learnSpam) {
      fetch(`${RSPAMD_URL}/learnspam`, { method: "POST", body: String(rawMessage) }).catch(() => {});
    }

    return {
      event_uid: eventUid,
      bounce_type: bType,
      source: src,
      suppressed: Boolean(suppressed),
      retry_count: retryCount,
      next_retry_at: nextRetryAt,
      health
    };
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

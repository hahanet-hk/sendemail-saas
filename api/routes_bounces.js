import crypto from "node:crypto";
import {
  evaluateCircuitBreaker,
  getCircuitHealth,
  ingestBounceEvent
} from "./domains/reputation/index.js";

const INTERNAL_BOUNCE_SERVICE = "sendemail-bounce-parser";

/** Constant-time compare for bounce ingest secret. Exported for unit tests. */
export function bounceIngestSecretsMatch(provided, expected) {
  if (!expected || provided == null || provided === "") return false;
  const a = Buffer.from(String(provided));
  const b = Buffer.from(String(expected));
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export { evaluateCircuitBreaker, getCircuitHealth };

export function registerBounceGuard(app, pool) {
  app.use("/api/v1/send", async (req, res, next) => {
    if (req.method !== "POST") return next();
    let tid = req.tenant?.id;
    if (!tid) {
      const authHdr = String(req.headers.authorization || "");
      if (authHdr.startsWith("Bearer ")) {
        const rawKey = authHdr.slice(7).trim();
        const keyHash = crypto.createHash("sha256").update(rawKey).digest("hex");
        const [[kRow]] = await pool.query("SELECT tenant_id FROM api_keys WHERE key_hash=? AND revoked_at IS NULL LIMIT 1", [keyHash]);
        if (kRow) tid = kRow.tenant_id;
      }
    }
    if (!tid) return next();
    const [[t]] = await pool.query("SELECT sending_frozen_at, freeze_reason, hourly_limit FROM tenants WHERE id=? LIMIT 1", [tid]);
    if (t?.sending_frozen_at) {
      return res.status(403).json({
        error: "SENDING_FROZEN",
        message: "租戶發信權限已因風控熔斷自動凍結，請前往戰情室審核或聯繫支援。",
        reason: t.freeze_reason,
        frozen_at: t.sending_frozen_at
      });
    }
    if (t?.hourly_limit) {
      const [[hr]] = await pool.query("SELECT COALESCE(SUM(recipient_count),0) AS cnt FROM email_dispatches WHERE tenant_id=? AND created_at >= DATE_SUB(NOW(), INTERVAL 1 HOUR)", [tid]);
      const reqCount = Array.isArray(req.body?.to) ? req.body.to.length : 1;
      if (Number(hr?.cnt || 0) + reqCount > Number(t.hourly_limit)) {
        return res.status(429).json({
          error: "HOURLY_WARMUP_LIMIT_EXCEEDED",
          message: `已達當前信譽分級每小時發信上限（${t.hourly_limit} 封/小時），請稍後再試。`,
          hourly_limit: Number(t.hourly_limit)
        });
      }
    }
    next();
  });
}

export function registerBounceRoutes(app, pool, auth) {
  // 前置熔斷保護：凍結中的租戶立即攔截發信請求
  app.use("/api/v1/send", async (req, res, next) => {
    if (req.method !== "POST") return next();
    let tid = req.tenant?.id;
    if (!tid) {
      const authHdr = String(req.headers.authorization || "");
      if (authHdr.startsWith("Bearer ")) {
        const rawKey = authHdr.slice(7).trim();
        const keyHash = crypto.createHash("sha256").update(rawKey).digest("hex");
        const [[kRow]] = await pool.query("SELECT tenant_id FROM api_keys WHERE key_hash=? AND revoked_at IS NULL LIMIT 1", [keyHash]);
        if (kRow) tid = kRow.tenant_id;
      }
    }
    if (!tid) return next();
    const [[t]] = await pool.query("SELECT sending_frozen_at, freeze_reason FROM tenants WHERE id=? LIMIT 1", [tid]);
    if (t?.sending_frozen_at) {
      return res.status(403).json({
        error: "SENDING_FROZEN",
        message: "租戶發信權限已因風控熔斷自動凍結，請前往戰情室審核或聯繫支援。",
        reason: t.freeze_reason,
        frozen_at: t.sending_frozen_at
      });
    }
    next();
  });

  // 雙源退信與投訴接收端點（支援 VERP DSN、Gmail API 與 ISP FBL）
  // Internal bypass requires BOUNCE_INGEST_SECRET + service name; without secret, only tenant auth.
  app.post("/api/v1/bounces/ingest", async (req, res, next) => {
    const expected = process.env.BOUNCE_INGEST_SECRET;
    const claimsInternal = req.headers["x-internal-service"] === INTERNAL_BOUNCE_SERVICE;
    if (claimsInternal) {
      if (!expected) {
        // Fail closed: no secret configured → refuse forged internal bypass (do not next()).
        return res.status(503).json({ error: "BOUNCE_INGEST_SECRET_NOT_CONFIGURED" });
      }
      if (bounceIngestSecretsMatch(req.headers["x-bounce-ingest-secret"], expected)) {
        return next();
      }
      return res.status(401).json({ error: "INVALID_BOUNCE_INGEST_SECRET" });
    }
    return auth(req, res, next);
  }, async (req, res) => {
    const { recipient_email, source, bounce_type, smtp_code, diagnostic_message, dispatch_uid, verp_address, raw_message } = req.body || {};
    let tenantId = req.tenant?.id || null;
    let resolvedDispatch = dispatch_uid || null;

    if (!resolvedDispatch && verp_address) {
      const m = String(verp_address).match(/^bounce\+([a-zA-Z0-9_-]+)@/i);
      if (m) resolvedDispatch = m[1];
    }
    if (!tenantId && resolvedDispatch) {
      const [[disp]] = await pool.query("SELECT tenant_id FROM email_dispatches WHERE dispatch_uid=? LIMIT 1", [resolvedDispatch]);
      if (disp) tenantId = disp.tenant_id;
    }
    const email = String(recipient_email || "").trim().toLowerCase();
    if (!tenantId || !email || !email.includes("@")) {
      return res.status(400).json({ error: "INVALID_BOUNCE_PAYLOAD", message: "需要有效的 recipient_email 與租戶上下文或 VERP dispatch_uid。" });
    }

    try {
      const result = await ingestBounceEvent(pool, {
        tenantId,
        email,
        source,
        bounceType: bounce_type,
        smtpCode: smtp_code,
        diagnosticMessage: diagnostic_message,
        dispatchUid: resolvedDispatch,
        rawMessage: raw_message
      });
      res.status(201).json(result);
    } catch (e) {
      res.status(500).json({ error: "BOUNCE_INGEST_FAILED", message: e.message });
    }
  });

  // 查詢租戶退信歸因明細與滑動視窗風控狀態（純讀；不觸發熔斷凍結）
  app.get("/api/v1/bounces", auth, async (req, res) => {
    const tid = req.tenant.id;
    const [[tenant]] = await pool.query("SELECT reputation_score, hourly_limit, sending_frozen_at, freeze_reason FROM tenants WHERE id=?", [tid]);
    const health = await getCircuitHealth(pool, tid);
    const [events] = await pool.query(
      "SELECT event_uid, dispatch_uid, recipient_email, source, bounce_type, smtp_code, diagnostic_message, retry_count, next_retry_at, suppressed, created_at FROM bounce_events WHERE tenant_id=? ORDER BY id DESC LIMIT 50",
      [tid]
    );
    const [alerts] = await pool.query(
      "SELECT alert_uid, alert_type, severity, summary, metrics, notified_channels, resolution, resolved_at, created_at FROM ops_alerts WHERE tenant_id=? ORDER BY id DESC LIMIT 20",
      [tid]
    );
    res.json({ tenant_risk: tenant, health, events, alerts });
  });

  // 戰情室告警一鍵審核（放行解除凍結或永久封禁）
  app.post("/api/v1/ops/alerts/:alertUid/resolve", auth, async (req, res) => {
    const { action } = req.body || {};
    if (!["released", "banned"].includes(action)) return res.status(400).json({ error: "INVALID_ACTION" });
    const [[alert]] = await pool.query("SELECT id, tenant_id FROM ops_alerts WHERE alert_uid=? AND tenant_id=? LIMIT 1", [req.params.alertUid, req.tenant.id]);
    if (!alert) return res.status(404).json({ error: "ALERT_NOT_FOUND" });

    await pool.query("UPDATE ops_alerts SET resolution=?, resolved_at=NOW() WHERE id=?", [action, alert.id]);
    if (action === "released") {
      await pool.query("UPDATE tenants SET sending_frozen_at=NULL, freeze_reason=NULL, reputation_score=GREATEST(reputation_score, 80) WHERE id=?", [alert.tenant_id]);
    } else {
      await pool.query("UPDATE tenants SET sending_frozen_at=COALESCE(sending_frozen_at, NOW()), freeze_reason='Admin confirmed abuse ban', reputation_score=0 WHERE id=?", [alert.tenant_id]);
    }
    res.json({ alert_uid: req.params.alertUid, resolution: action });
  });
}

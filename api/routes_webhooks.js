import crypto from "node:crypto";
import { validateSafeWebhookUrl } from "./ssrf_guard.js";
import {
  dispatchTenantWebhooks,
  deliverToEndpoint,
  publicWebhookEndpoint,
  claimIngestEvent
} from "./domains/webhooks/index.js";

const SUPPRESS_EVENTS = new Set(["hard_bounce", "complained", "unsubscribed"]);

/** Re-export for billing_guard / quota and other callers — signature unchanged (+ optional 5th opts). */
export { dispatchTenantWebhooks, deliverToEndpoint };

export async function registerWebhookRoutes(app, pool, auth) {
  await pool.query(`CREATE TABLE IF NOT EXISTS webhook_endpoints (
    id INT AUTO_INCREMENT PRIMARY KEY,
    tenant_id INT NOT NULL,
    url VARCHAR(512) NOT NULL,
    signing_secret VARCHAR(128) NOT NULL,
    events JSON NOT NULL,
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_wh_tenant (tenant_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);

  await pool.query(`CREATE TABLE IF NOT EXISTS webhook_deliveries (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    tenant_id INT NOT NULL,
    endpoint_id INT NOT NULL,
    event_type VARCHAR(64) NOT NULL,
    recipient_email VARCHAR(255) NULL,
    payload MEDIUMTEXT NOT NULL,
    response_status INT NOT NULL DEFAULT 0,
    response_body TEXT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_whd_tenant (tenant_id, id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);

  app.get("/api/v1/webhooks", auth, async (req, res) => {
    const [rows] = await pool.query(
      "SELECT id, url, signing_secret, events, is_active, created_at FROM webhook_endpoints WHERE tenant_id=? ORDER BY id DESC",
      [req.tenant.id]
    );
    res.json({ webhooks: rows.map(publicWebhookEndpoint) });
  });

  app.post("/api/v1/webhooks", auth, async (req, res) => {
    const { url, events } = req.body || {};
    const check = await validateSafeWebhookUrl(url);
    if (!check.ok) return res.status(400).json({ error: check.error });

    const secret = `whsec_${crypto.randomBytes(24).toString("hex")}`;
    const evList = Array.isArray(events) && events.length ? events : ["*"];
    const [ins] = await pool.query(
      "INSERT INTO webhook_endpoints (tenant_id, url, signing_secret, events) VALUES (?,?,?,?)",
      [req.tenant.id, check.url, secret, JSON.stringify(evList)]
    );
    // One-time full secret on create only
    res.status(201).json({ id: ins.insertId, url: check.url, signing_secret: secret, events: evList, is_active: 1 });
  });

  app.delete("/api/v1/webhooks/:id", auth, async (req, res) => {
    await pool.query("DELETE FROM webhook_endpoints WHERE id=? AND tenant_id=?", [req.params.id, req.tenant.id]);
    res.json({ ok: true });
  });

  app.get("/api/v1/webhooks/deliveries", auth, async (req, res) => {
    const [rows] = await pool.query(
      "SELECT d.id, d.endpoint_id, e.url, d.event_type, d.recipient_email, d.response_status, d.response_body, d.created_at FROM webhook_deliveries d LEFT JOIN webhook_endpoints e ON e.id=d.endpoint_id WHERE d.tenant_id=? ORDER BY d.id DESC LIMIT 50",
      [req.tenant.id]
    );
    res.json({ deliveries: rows });
  });

  app.post("/api/v1/webhooks/:id/test", auth, async (req, res) => {
    const [rows] = await pool.query(
      "SELECT id, url, signing_secret, events, tenant_id FROM webhook_endpoints WHERE id=? AND tenant_id=?",
      [req.params.id, req.tenant.id]
    );
    if (!rows.length) return res.status(404).json({ error: "NOT_FOUND" });
    // Single endpoint only — do not fan-out to all tenant webhooks
    await deliverToEndpoint(pool, rows[0], "test.ping", {
      message: "Hello from sendemail.ai webhook engine"
    }, { tenantId: req.tenant.id, retry: false });
    res.json({ ok: true });
  });

  app.post("/api/v1/webhooks/ingest", auth, async (req, res) => {
    try {
      const { event_type, email, dispatch_uid, reason, event_id } = req.body || {};
      if (!event_type || !email) return res.status(400).json({ error: "MISSING_FIELDS" });
      const normEmail = String(email).trim().toLowerCase();

      const claim = claimIngestEvent(req.tenant.id, {
        event_id,
        event_type,
        email: normEmail,
        dispatch_uid
      });
      if (claim.duplicate) {
        return res.json({
          ok: true,
          duplicate: true,
          event_type,
          email: normEmail,
          auto_suppressed: false
        });
      }

      let autoSuppressed = false;
      if (SUPPRESS_EVENTS.has(event_type)) {
        const rMap = { hard_bounce: "hard_bounce", complained: "complaint", unsubscribed: "unsubscribe" };
        await pool.query(
          "INSERT INTO suppressions (tenant_id, email, reason) VALUES (?,?,?) ON DUPLICATE KEY UPDATE reason=VALUES(reason)",
          [req.tenant.id, normEmail, rMap[event_type] || "hard_bounce"]
        );
        autoSuppressed = true;
      }

      // Await first-attempt parallel delivery; failures schedule one fire-and-forget retry
      await dispatchTenantWebhooks(pool, req.tenant.id, event_type, {
        email: normEmail,
        dispatch_uid: dispatch_uid || null,
        reason: reason || event_type,
        auto_suppressed: autoSuppressed
      });

      res.json({ ok: true, event_type, email: normEmail, auto_suppressed: autoSuppressed });
    } catch (err) {
      res.status(500).json({ error: err.code || "INGEST_FAILED", message: err.sqlMessage || err.message });
    }
  });
}

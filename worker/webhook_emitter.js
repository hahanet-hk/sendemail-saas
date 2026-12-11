import crypto from "node:crypto";
import { validateSafeWebhookUrl } from "./ssrf_guard.js";

const SUPPRESS_EVENTS = new Set(["hard_bounce", "complained", "unsubscribed"]);
const DEFAULT_RETRY_DELAY_MS = 2500;
const DELIVER_TIMEOUT_MS = 6000;

export function isHardBounceError(errMsg) {
  const s = String(errMsg || "");
  return /\b55[0-4]\b|user unknown|no such user|mailbox unavailable|does not exist|invalid recipient|recipient rejected/i.test(s);
}

export async function resolveTenantId(pool, tenantId, dispatchUid) {
  if (tenantId) return tenantId;
  if (!dispatchUid) return null;
  const [rows] = await pool.query("SELECT tenant_id FROM email_dispatches WHERE dispatch_uid = ? LIMIT 1", [dispatchUid]);
  return rows.length ? rows[0].tenant_id : null;
}

/** Safe parse of webhook_endpoints.events (string or array). Never throws. */
export function parseEndpointEvents(events) {
  try {
    if (Array.isArray(events)) return events;
    if (events == null || events === "") return [];
    if (typeof events === "string") {
      const parsed = JSON.parse(events);
      return Array.isArray(parsed) ? parsed : [];
    }
    return [];
  } catch {
    return [];
  }
}

async function deliverOne(pool, tid, ep, eventType, normEmail, bodyStr) {
  // signing_secret is used only for HMAC — never log ep or secret
  const ts = Math.floor(Date.now() / 1000);
  const sig = crypto.createHmac("sha256", ep.signing_secret).update(`${ts}.${bodyStr}`).digest("hex");
  let status = 0;
  let respText = "";
  try {
    const check = await validateSafeWebhookUrl(ep.url);
    if (!check.ok) throw new Error(`Blocked by SSRF policy: ${check.error}`);

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), DELIVER_TIMEOUT_MS);
    try {
      const r = await fetch(check.url, {
        method: "POST",
        redirect: "error",
        headers: {
          "Content-Type": "application/json",
          "User-Agent": "SendEmail-Webhook/1.0",
          "X-SendEmail-Event": eventType,
          "X-SendEmail-Signature": `t=${ts},v1=${sig}`
        },
        body: bodyStr,
        signal: ctrl.signal
      });
      status = r.status;
      respText = (await r.text()).slice(0, 500);
    } finally {
      clearTimeout(timer);
    }
  } catch (e) {
    respText = String(e.message || e).slice(0, 500);
  }

  await pool
    .query(
      "INSERT INTO webhook_deliveries (tenant_id, endpoint_id, event_type, recipient_email, payload, response_status, response_body) VALUES (?,?,?,?,?,?,?)",
      [tid, ep.id, eventType, normEmail, bodyStr, status, respText]
    )
    .catch(() => {});

  return status >= 200 && status < 300;
}

function scheduleRetry(pool, tid, ep, eventType, normEmail, bodyStr) {
  const timer = setTimeout(() => {
    deliverOne(pool, tid, ep, eventType, normEmail, bodyStr).catch(() => {});
  }, DEFAULT_RETRY_DELAY_MS);
  if (typeof timer.unref === "function") timer.unref();
}

export async function emitWebhookEvent(pool, { tenantId, dispatchUid, eventType, email, reason, messageId }) {
  const tid = await resolveTenantId(pool, tenantId, dispatchUid);
  if (!tid) return;

  const normEmail = email ? String(email).trim().toLowerCase() : null;
  let autoSuppressed = false;

  if (normEmail && SUPPRESS_EVENTS.has(eventType)) {
    const rMap = { hard_bounce: "hard_bounce", complained: "complaint", unsubscribed: "unsubscribe" };
    await pool
      .query(
        "INSERT INTO suppressions (tenant_id, email, reason) VALUES (?,?,?) ON DUPLICATE KEY UPDATE reason=VALUES(reason)",
        [tid, normEmail, rMap[eventType] || "hard_bounce"]
      )
      .catch(() => {});
    autoSuppressed = true;
  }

  const [eps] = await pool.query(
    "SELECT id, url, signing_secret, events FROM webhook_endpoints WHERE tenant_id=? AND is_active=1",
    [tid]
  );
  if (!eps.length) return;

  const payloadObj = {
    id: `evt_${crypto.randomUUID()}`,
    type: eventType,
    created_at: new Date().toISOString(),
    data: {
      email: normEmail,
      dispatch_uid: dispatchUid || null,
      message_id: messageId || null,
      reason: reason || eventType,
      auto_suppressed: autoSuppressed
    }
  };
  const bodyStr = JSON.stringify(payloadObj);

  const targets = eps.filter((ep) => {
    const subs = parseEndpointEvents(ep.events);
    if (!subs.length) return true;
    return subs.includes("*") || subs.includes(eventType);
  });

  const settled = await Promise.allSettled(
    targets.map((ep) => deliverOne(pool, tid, ep, eventType, normEmail, bodyStr))
  );

  for (let i = 0; i < settled.length; i++) {
    const s = settled[i];
    const ok = s.status === "fulfilled" && s.value === true;
    if (!ok) scheduleRetry(pool, tid, targets[i], eventType, normEmail, bodyStr);
  }
}

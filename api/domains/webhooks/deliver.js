import crypto from "node:crypto";
import { validateSafeWebhookUrl } from "../../ssrf_guard.js";

const DEFAULT_RETRY_DELAY_MS = 2500;
const DELIVER_TIMEOUT_MS = 6000;

/**
 * Parse endpoint events JSON safely (mysql2 may return string or array).
 * @returns {string[]}
 */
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

function endpointSubscribes(ep, eventType) {
  const subs = parseEndpointEvents(ep.events);
  if (!subs.length) return true;
  return subs.includes("*") || subs.includes(eventType);
}

function buildPayload(eventType, data) {
  return {
    id: `evt_${crypto.randomUUID()}`,
    type: eventType,
    created_at: new Date().toISOString(),
    data
  };
}

async function recordDelivery(pool, tenantId, endpointId, eventType, email, bodyStr, status, respText) {
  await pool
    .query(
      "INSERT INTO webhook_deliveries (tenant_id, endpoint_id, event_type, recipient_email, payload, response_status, response_body) VALUES (?,?,?,?,?,?,?)",
      [tenantId, endpointId, eventType, email || null, bodyStr, status, respText]
    )
    .catch(() => {});
}

/**
 * Deliver one event payload to a single endpoint. Writes webhook_deliveries.
 * Does not schedule retries by itself — caller decides.
 *
 * @param {object} pool
 * @param {{ id: number, url: string, signing_secret: string, events?: unknown, tenant_id?: number }} ep
 * @param {string} eventType
 * @param {object} data
 * @param {object} [options]
 * @param {number} [options.tenantId]
 * @param {object} [options.payloadObj] shared payload (same evt id across endpoints)
 * @param {string} [options.bodyStr]
 * @param {typeof fetch} [options.fetchFn]
 * @param {typeof validateSafeWebhookUrl} [options.validateUrl]
 * @returns {Promise<{ ok: boolean, status: number, response: string, bodyStr: string, payloadObj: object }>}
 */
export async function deliverToEndpoint(pool, ep, eventType, data, options = {}) {
  const tenantId = options.tenantId ?? ep.tenant_id;
  const payloadObj = options.payloadObj || buildPayload(eventType, data);
  const bodyStr = options.bodyStr || JSON.stringify(payloadObj);
  const fetchFn = options.fetchFn || globalThis.fetch;
  const validateUrl = options.validateUrl || validateSafeWebhookUrl;

  const ts = Math.floor(Date.now() / 1000);
  const sig = crypto.createHmac("sha256", ep.signing_secret).update(`${ts}.${bodyStr}`).digest("hex");
  let status = 0;
  let respText = "";

  try {
    const check = await validateUrl(ep.url);
    if (!check.ok) throw new Error(`Blocked by SSRF policy: ${check.error}`);

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), DELIVER_TIMEOUT_MS);
    try {
      const r = await fetchFn(check.url, {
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

  if (tenantId != null) {
    await recordDelivery(pool, tenantId, ep.id, eventType, data?.email, bodyStr, status, respText);
  }

  const ok = status >= 200 && status < 300;
  return { ok, status, response: respText, bodyStr, payloadObj };
}

/**
 * Fire-and-forget single delayed retry for a failed endpoint (does not block caller).
 * Note: intentional setTimeout retry — not a durable queue.
 */
export function scheduleEndpointRetry(pool, ep, eventType, data, deliverResult, options = {}) {
  const delayMs = options.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS;
  const payloadObj = deliverResult.payloadObj;
  const bodyStr = deliverResult.bodyStr;
  const timer = setTimeout(() => {
    deliverToEndpoint(pool, ep, eventType, data, {
      ...options,
      payloadObj,
      bodyStr,
      scheduleRetry: false
    }).catch(() => {});
  }, delayMs);
  // Allow process to exit in tests without waiting on retry timers
  if (typeof timer.unref === "function") timer.unref();
  return timer;
}

/**
 * Dispatch event to all (or one) active tenant webhook endpoints.
 * First attempts run in parallel via Promise.allSettled; failures get one fire-and-forget delayed retry.
 *
 * Signature preserved: (pool, tenantId, eventType, data[, options]).
 *
 * @param {object} [options]
 * @param {number|string} [options.endpointId] only this endpoint (for test ping)
 * @param {boolean} [options.retry=true] schedule one delayed retry on failure
 * @param {number} [options.retryDelayMs]
 * @param {typeof fetch} [options.fetchFn]
 * @param {typeof validateSafeWebhookUrl} [options.validateUrl]
 */
export async function dispatchTenantWebhooks(pool, tenantId, eventType, data, options = {}) {
  const params = [tenantId];
  let sql =
    "SELECT id, url, signing_secret, events, tenant_id FROM webhook_endpoints WHERE tenant_id=? AND is_active=1";
  if (options.endpointId != null) {
    sql += " AND id=?";
    params.push(options.endpointId);
  }

  const [eps] = await pool.query(sql, params);
  if (!eps?.length) return { attempted: 0, results: [] };

  const payloadObj = buildPayload(eventType, data);
  const bodyStr = JSON.stringify(payloadObj);
  const doRetry = options.retry !== false;

  const targets = eps.filter((ep) => endpointSubscribes(ep, eventType));
  const settled = await Promise.allSettled(
    targets.map((ep) =>
      deliverToEndpoint(pool, ep, eventType, data, {
        ...options,
        tenantId,
        payloadObj,
        bodyStr
      })
    )
  );

  const results = [];
  for (let i = 0; i < settled.length; i++) {
    const ep = targets[i];
    const s = settled[i];
    if (s.status === "fulfilled") {
      results.push({ endpointId: ep.id, ...s.value });
      if (doRetry && !s.value.ok) {
        scheduleEndpointRetry(pool, ep, eventType, data, s.value, { ...options, tenantId });
      }
    } else {
      results.push({
        endpointId: ep.id,
        ok: false,
        status: 0,
        response: String(s.reason?.message || s.reason || "dispatch_failed").slice(0, 500)
      });
      if (doRetry) {
        scheduleEndpointRetry(
          pool,
          ep,
          eventType,
          data,
          { payloadObj, bodyStr, ok: false, status: 0, response: "" },
          { ...options, tenantId }
        );
      }
    }
  }

  return { attempted: targets.length, results };
}

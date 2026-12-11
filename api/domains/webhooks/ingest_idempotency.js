import crypto from "node:crypto";

/** Process-local short window to skip duplicate ingest (suppressions / outbound). */
const DEFAULT_TTL_MS = 60_000;
const MAX_ENTRIES = 10_000;

const recent = new Map(); // key -> expiresAt

function prune(now = Date.now()) {
  for (const [k, exp] of recent) {
    if (exp <= now) recent.delete(k);
  }
  if (recent.size <= MAX_ENTRIES) return;
  // Drop oldest half when over capacity
  const drop = Math.floor(recent.size / 2);
  let i = 0;
  for (const k of recent.keys()) {
    recent.delete(k);
    if (++i >= drop) break;
  }
}

/**
 * Build idempotency key from optional event_id or hash(tenant+type+email+dispatch_uid).
 */
export function buildIngestIdempotencyKey(tenantId, { event_id, event_type, email, dispatch_uid } = {}) {
  const tid = String(tenantId ?? "");
  if (event_id != null && String(event_id).trim()) {
    return `eid:${tid}:${String(event_id).trim().slice(0, 128)}`;
  }
  const type = String(event_type || "").trim().toLowerCase();
  const em = String(email || "").trim().toLowerCase();
  const uid = String(dispatch_uid || "").trim();
  const digest = crypto
    .createHash("sha256")
    .update(`${tid}|${type}|${em}|${uid}`)
    .digest("hex")
    .slice(0, 32);
  return `h:${digest}`;
}

/**
 * Claim an ingest event for the short window.
 * @returns {{ claimed: boolean, key: string, duplicate: boolean }}
 */
export function claimIngestEvent(tenantId, fields, { ttlMs = DEFAULT_TTL_MS, now = Date.now() } = {}) {
  prune(now);
  const key = buildIngestIdempotencyKey(tenantId, fields);
  const existing = recent.get(key);
  if (existing != null && existing > now) {
    return { claimed: false, key, duplicate: true };
  }
  recent.set(key, now + Math.max(1000, Number(ttlMs) || DEFAULT_TTL_MS));
  return { claimed: true, key, duplicate: false };
}

/** Test helper: clear process-local cache. */
export function resetIngestIdempotencyCache() {
  recent.clear();
}

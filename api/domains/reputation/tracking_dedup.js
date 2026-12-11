/**
 * In-process open/click event dedup (tracking_uid + IP, short TTL window).
 *
 * LIMITATION: process-local Map only — multi-replica API instances each keep
 * their own window, so cross-replica duplicates are possible. Prefer Redis
 * when a shared store is wired; until then this still stops pixel storms
 * against a single process.
 */

const DEFAULT_WINDOW_MS = 60_000;
const MAX_ENTRIES = 50_000;

/** @type {Map<string, number>} key → expiresAt (epoch ms) */
const seen = new Map();

export function getTrackingDedupWindowMs() {
  const n = Number(process.env.TRACKING_DEDUP_WINDOW_MS || DEFAULT_WINDOW_MS);
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_WINDOW_MS;
}

function pruneExpired(now) {
  // Map iteration order is insertion order; expired entries tend to be at the front
  // after a steady TTL stream. Always drop expired; hard-cap if still oversized.
  for (const [k, exp] of seen) {
    if (exp <= now) seen.delete(k);
  }
  while (seen.size >= MAX_ENTRIES) {
    const first = seen.keys().next().value;
    if (first == null) break;
    seen.delete(first);
  }
}

/**
 * @param {"open"|"click"} eventType
 * @param {string} trackingUid
 * @param {string} ip
 * @returns {boolean} true if this event should be INSERTed; false if duplicate within window
 */
export function shouldRecordTrackingEvent(eventType, trackingUid, ip) {
  const uid = String(trackingUid || "").slice(0, 64);
  const addr = String(ip || "").slice(0, 45) || "unknown";
  if (!uid) return false;

  const now = Date.now();
  pruneExpired(now);

  const key = `${eventType}:${uid}:${addr}`;
  const exp = seen.get(key);
  if (exp != null && exp > now) return false;

  seen.set(key, now + getTrackingDedupWindowMs());
  return true;
}

/** Test helper: clear in-memory state. */
export function resetTrackingDedupForTests() {
  seen.clear();
}

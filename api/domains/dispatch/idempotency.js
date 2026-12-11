import { ensureDispatchIdempotencyTable } from "./ensure_schema.js";

const IDEM_TTL_HOURS = 24;
const MAX_KEY_LEN = 191;

/**
 * Resolve Idempotency-Key from header (preferred) or body.
 * Returns normalized string or null.
 */
export function extractIdempotencyKey(req) {
  const header =
    req?.headers?.["idempotency-key"] ??
    req?.headers?.["Idempotency-Key"] ??
    null;
  const fromHeader = header != null ? String(header).trim() : "";
  if (fromHeader) return fromHeader.slice(0, MAX_KEY_LEN);

  const bodyKey = req?.body?.idempotency_key ?? req?.body?.idempotencyKey ?? null;
  const fromBody = bodyKey != null ? String(bodyKey).trim() : "";
  if (fromBody) return fromBody.slice(0, MAX_KEY_LEN);

  return null;
}

/**
 * Look up a prior successful enqueue for the same tenant+key within 24h.
 * @returns {{ dispatch_uid: string, response: object } | null}
 */
export async function findIdempotentDispatch(pool, tenantId, idempotencyKey) {
  if (!idempotencyKey) return null;
  await ensureDispatchIdempotencyTable(pool);

  const [rows] = await pool.query(
    `SELECT dispatch_uid, response_json, created_at
     FROM dispatch_idempotency
     WHERE tenant_id=? AND idempotency_key=?
       AND created_at >= DATE_SUB(NOW(), INTERVAL ? HOUR)
     LIMIT 1`,
    [tenantId, idempotencyKey, IDEM_TTL_HOURS]
  );
  if (!rows.length) return null;

  let response = null;
  const raw = rows[0].response_json;
  if (raw != null) {
    try {
      response = typeof raw === "string" ? JSON.parse(raw) : raw;
    } catch {
      response = null;
    }
  }
  return { dispatch_uid: rows[0].dispatch_uid, response };
}

/**
 * Persist idempotency mapping after dispatch row is created.
 * On duplicate key (concurrent replay), returns existing row instead of throwing.
 */
export async function recordIdempotentDispatch(pool, tenantId, idempotencyKey, dispatchUid, responseObj) {
  if (!idempotencyKey) return { ok: true, replay: false };

  await ensureDispatchIdempotencyTable(pool);
  const responseJson = responseObj != null ? JSON.stringify(responseObj) : null;

  try {
    await pool.query(
      `INSERT INTO dispatch_idempotency (tenant_id, idempotency_key, dispatch_uid, response_json)
       VALUES (?, ?, ?, ?)`,
      [tenantId, idempotencyKey, dispatchUid, responseJson]
    );
    return { ok: true, replay: false };
  } catch (err) {
    const dup =
      err?.code === "ER_DUP_ENTRY" ||
      Number(err?.errno) === 1062 ||
      /Duplicate entry/i.test(String(err?.message || ""));
    if (!dup) throw err;

    const existing = await findIdempotentDispatch(pool, tenantId, idempotencyKey);
    if (existing) return { ok: true, replay: true, existing };
    throw err;
  }
}

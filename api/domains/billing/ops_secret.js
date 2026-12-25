import { timingSafeEqualString } from "./superadmin.js";

export const DIRECTUS_OPS_SECRET_HEADER = "x-directus-ops-secret";

export function getDirectusOpsSecret() {
  return String(process.env.DIRECTUS_OPS_SECRET || "").trim();
}

/**
 * Internal Directus ops gate.
 * Missing env → 503. Missing/wrong header → 401. Timing-safe compare.
 * Does not accept SAAS_ADMIN_SECRET, session cookies, or API keys.
 */
export function requireDirectusOpsSecret(req, res, next) {
  const expected = getDirectusOpsSecret();
  if (!expected) {
    return res.status(503).json({
      error: "DIRECTUS_OPS_SECRET_NOT_CONFIGURED",
      message: "Directus ops secret is not configured.",
    });
  }
  const provided = String(req.headers[DIRECTUS_OPS_SECRET_HEADER] || "");
  if (!provided || !timingSafeEqualString(provided, expected)) {
    return res.status(401).json({
      error: "INVALID_DIRECTUS_OPS_SECRET",
    });
  }
  return next();
}

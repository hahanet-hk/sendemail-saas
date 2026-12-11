import crypto from "node:crypto";

/** Timing-safe string compare; unequal lengths reject before timingSafeEqual. */
export function timingSafeEqualString(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/** SuperAdmin = SUPERADMIN_EMAILS allow-list only (no first-user bootstrap). */
export async function isSuperAdmin(_pool, user) {
  if (!user?.email) return false;
  const allowList = String(process.env.SUPERADMIN_EMAILS || "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  return allowList.includes(user.email.toLowerCase());
}

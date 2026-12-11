import test from "node:test";
import assert from "node:assert/strict";
import { timingSafeEqualString, isSuperAdmin } from "./domains/billing/index.js";

test("timingSafeEqualString: match / mismatch / length reject", () => {
  assert.equal(timingSafeEqualString("hub-secret-abc", "hub-secret-abc"), true);
  assert.equal(timingSafeEqualString("hub-secret-abc", "hub-secret-xyz"), false);
  assert.equal(timingSafeEqualString("short", "longer-value"), false);
  assert.equal(timingSafeEqualString("", ""), true);
  assert.equal(timingSafeEqualString(null, "x"), false);
  assert.equal(timingSafeEqualString("x", undefined), false);
});

test("isSuperAdmin: SUPERADMIN_EMAILS only (no first-user)", async () => {
  const prev = process.env.SUPERADMIN_EMAILS;
  try {
    process.env.SUPERADMIN_EMAILS = "admin@sendemail.ai, ops@example.com";
    assert.equal(await isSuperAdmin(null, { id: 1, email: "admin@sendemail.ai" }), true);
    assert.equal(await isSuperAdmin(null, { id: 1, email: "Admin@SendEmail.ai" }), true);
    assert.equal(await isSuperAdmin(null, { id: 1, email: "ops@example.com" }), true);
    assert.equal(await isSuperAdmin(null, { id: 1, email: "first@user.com" }), false);
    assert.equal(await isSuperAdmin(null, { id: 1 }), false);
    assert.equal(await isSuperAdmin(null, null), false);

    delete process.env.SUPERADMIN_EMAILS;
    assert.equal(await isSuperAdmin(null, { id: 1, email: "admin@sendemail.ai" }), false);
  } finally {
    if (prev === undefined) delete process.env.SUPERADMIN_EMAILS;
    else process.env.SUPERADMIN_EMAILS = prev;
  }
});

/*
 * Manual acceptance (needs running API + env):
 * 1) POST /api/v1/auth/sso/exchange without SSO_HUB_SHARED_SECRET → 503 SSO_HUB_NOT_CONFIGURED
 * 2) With secret set but wrong/missing x-sso-hub-secret → 401 INVALID_SSO_HUB_SECRET
 * 3) Confirm airwallex pending order → 403 CONFIRM_REQUIRES_PROVIDER_WEBHOOK; sandbox_sim → fulfill
 * 4) Airwallex webhook without AIRWALLEX_WEBHOOK_SECRET → 503; bad sig → 401
 * 5) SuperAdmin overview as non-allowlisted user (even first DB user) → 403
 */

import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { TOPUP_PACKAGES, getPriceByCurrency } from "./packages.js";
import { createAirwallexWebhookVerifier } from "../../routes_billing_oauth_live.js";

test("TOPUP_PACKAGES: known packs and currency prices", () => {
  assert.equal(TOPUP_PACKAGES.pack_10k.credits, 10000);
  assert.equal(getPriceByCurrency(TOPUP_PACKAGES.pack_10k, "USD", ""), 15);
  assert.equal(getPriceByCurrency(TOPUP_PACKAGES.pack_50k, "HKD", ""), 468);
  assert.equal(getPriceByCurrency(TOPUP_PACKAGES.pack_200k, "TWD", ""), 6350);
  assert.equal(TOPUP_PACKAGES.pack_missing, undefined);
});

test("createAirwallexWebhookVerifier: missing secret → 503", async () => {
  const prev = process.env.AIRWALLEX_WEBHOOK_SECRET;
  delete process.env.AIRWALLEX_WEBHOOK_SECRET;
  try {
    const verify = createAirwallexWebhookVerifier(null);
    let status = null;
    let body = null;
    let nextCalled = false;
    await verify(
      { headers: {}, body: {} },
      {
        status(code) {
          status = code;
          return this;
        },
        json(payload) {
          body = payload;
        }
      },
      () => {
        nextCalled = true;
      }
    );
    assert.equal(status, 503);
    assert.equal(body?.error, "AIRWALLEX_WEBHOOK_NOT_CONFIGURED");
    assert.equal(nextCalled, false);
  } finally {
    if (prev === undefined) delete process.env.AIRWALLEX_WEBHOOK_SECRET;
    else process.env.AIRWALLEX_WEBHOOK_SECRET = prev;
  }
});

test("createAirwallexWebhookVerifier: bad / good signature", async () => {
  const prev = process.env.AIRWALLEX_WEBHOOK_SECRET;
  process.env.AIRWALLEX_WEBHOOK_SECRET = "whsec_test_phase1";
  try {
    const verify = createAirwallexWebhookVerifier(null);
    const body = { name: "payment_intent.succeeded", data: { object: { merchant_order_id: "ord_x" } } };
    const ts = "1700000000";
    const expected = crypto
      .createHmac("sha256", process.env.AIRWALLEX_WEBHOOK_SECRET)
      .update(ts + JSON.stringify(body))
      .digest("hex");

    let badStatus = null;
    await verify(
      { headers: { "x-signature": "deadbeef", "x-timestamp": ts }, body },
      {
        status(code) {
          badStatus = code;
          return this;
        },
        json() {}
      },
      () => {}
    );
    assert.equal(badStatus, 401);

    let nextCalled = false;
    await verify(
      { headers: { "x-signature": expected, "x-timestamp": ts }, body },
      {
        status() {
          return this;
        },
        json() {}
      },
      () => {
        nextCalled = true;
      }
    );
    assert.equal(nextCalled, true);
  } finally {
    if (prev === undefined) delete process.env.AIRWALLEX_WEBHOOK_SECRET;
    else process.env.AIRWALLEX_WEBHOOK_SECRET = prev;
  }
});

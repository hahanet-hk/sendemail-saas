import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";

import {
  signTrackingUrl,
  verifyTrackingSignature,
  injectTrackingHtml
} from "./routes_tracking.js";
import { bounceIngestSecretsMatch } from "./routes_bounces.js";

const SECRET = "phase0-test-tracking-secret";

test("signTrackingUrl / verifyTrackingSignature roundtrip", () => {
  const uid = "dsp_abc123";
  const url = "https://example.com/landing?x=1";
  const sig = signTrackingUrl(uid, url, SECRET);
  assert.equal(typeof sig, "string");
  assert.equal(sig.length, 64);
  assert.equal(verifyTrackingSignature(uid, url, sig, SECRET), true);
  assert.equal(verifyTrackingSignature(uid, url, "0".repeat(64), SECRET), false);
  assert.equal(verifyTrackingSignature(uid, "https://evil.example/", sig, SECRET), false);
  assert.equal(verifyTrackingSignature("other_uid", url, sig, SECRET), false);
});

test("signTrackingUrl matches HMAC-SHA256(secret, uid|url)", () => {
  const uid = "dsp_x";
  const url = "https://www.sendemail.ai/";
  const expected = crypto.createHmac("sha256", SECRET).update(`${uid}|${url}`).digest("hex");
  assert.equal(signTrackingUrl(uid, url, SECRET), expected);
});

test("signTrackingUrl returns null without secret", () => {
  assert.equal(signTrackingUrl("uid", "https://a.example/", ""), null);
  assert.equal(verifyTrackingSignature("uid", "https://a.example/", "abc", ""), false);
});

test("injectTrackingHtml embeds signed query params", () => {
  const prev = process.env.TRACKING_LINK_SECRET;
  process.env.TRACKING_LINK_SECRET = SECRET;
  try {
    const uid = "dsp_inj";
    const target = "https://shop.example/path";
    const html = `<a href="${target}">Buy</a></body>`;
    const out = injectTrackingHtml(html, uid, "https://app.sendemail.ai");
    const expectedSig = signTrackingUrl(uid, target, SECRET);
    const expectedHref = `href="https://app.sendemail.ai/t/c/${uid}?u=${encodeURIComponent(target)}&s=${expectedSig}"`;
    assert.ok(out.includes(expectedHref), `expected signed href in: ${out}`);
  } finally {
    if (prev === undefined) delete process.env.TRACKING_LINK_SECRET;
    else process.env.TRACKING_LINK_SECRET = prev;
  }
});

test("bounceIngestSecretsMatch timing-safe equality", () => {
  assert.equal(bounceIngestSecretsMatch("same-secret", "same-secret"), true);
  assert.equal(bounceIngestSecretsMatch("wrong", "same-secret"), false);
  assert.equal(bounceIngestSecretsMatch("", "same-secret"), false);
  assert.equal(bounceIngestSecretsMatch("same-secret", ""), false);
  assert.equal(bounceIngestSecretsMatch(undefined, "x"), false);
  assert.equal(bounceIngestSecretsMatch("x", undefined), false);
});

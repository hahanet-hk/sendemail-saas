import test from "node:test";
import assert from "node:assert/strict";
import { maskSigningSecretPrefix, publicWebhookEndpoint } from "./mask.js";

test("maskSigningSecretPrefix: first 8 chars + ****", () => {
  assert.equal(maskSigningSecretPrefix("whsec_abcdefghijklmnopqrstuvwxyz"), "whsec_ab****");
  assert.equal(maskSigningSecretPrefix("short"), "short****");
  assert.equal(maskSigningSecretPrefix(null), null);
  assert.equal(maskSigningSecretPrefix(""), null);
});

test("publicWebhookEndpoint: omits full signing_secret", () => {
  const row = {
    id: 1,
    url: "https://example.com/hook",
    signing_secret: "whsec_abcdefghijklmnopqrstuvwxyz",
    events: ["*"],
    is_active: 1
  };
  const out = publicWebhookEndpoint(row);
  assert.equal(out.signing_secret, undefined);
  assert.equal(out.signing_secret_prefix, "whsec_ab****");
  assert.equal(out.url, row.url);
  assert.equal(out.id, 1);
});

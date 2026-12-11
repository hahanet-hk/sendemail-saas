import test from "node:test";
import assert from "node:assert/strict";
import { parseEndpointEvents, isHardBounceError } from "./webhook_emitter.js";

test("parseEndpointEvents: handles corrupt JSON without throw", () => {
  assert.deepEqual(parseEndpointEvents('["*"]'), ["*"]);
  assert.deepEqual(parseEndpointEvents(["hard_bounce"]), ["hard_bounce"]);
  assert.deepEqual(parseEndpointEvents("{bad"), []);
  assert.deepEqual(parseEndpointEvents(undefined), []);
});

test("isHardBounceError: detects SMTP hard bounce phrases", () => {
  assert.equal(isHardBounceError("550 user unknown"), true);
  assert.equal(isHardBounceError("temporary greylist"), false);
});

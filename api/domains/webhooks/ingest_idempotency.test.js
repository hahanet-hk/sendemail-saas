import test from "node:test";
import assert from "node:assert/strict";
import {
  buildIngestIdempotencyKey,
  claimIngestEvent,
  resetIngestIdempotencyCache
} from "./ingest_idempotency.js";

test("buildIngestIdempotencyKey: prefers event_id", () => {
  const a = buildIngestIdempotencyKey(9, {
    event_id: "evt_custom_1",
    event_type: "hard_bounce",
    email: "a@b.com"
  });
  const b = buildIngestIdempotencyKey(9, {
    event_id: "evt_custom_1",
    event_type: "other",
    email: "other@b.com"
  });
  assert.equal(a, b);
  assert.ok(a.startsWith("eid:9:"));
});

test("buildIngestIdempotencyKey: hash fallback is stable", () => {
  const a = buildIngestIdempotencyKey(3, {
    event_type: "hard_bounce",
    email: "User@Ex.COM",
    dispatch_uid: "d1"
  });
  const b = buildIngestIdempotencyKey(3, {
    event_type: "hard_bounce",
    email: "user@ex.com",
    dispatch_uid: "d1"
  });
  assert.equal(a, b);
  assert.ok(a.startsWith("h:"));
});

test("claimIngestEvent: short-window duplicate", () => {
  resetIngestIdempotencyCache();
  const fields = { event_type: "hard_bounce", email: "x@y.com", dispatch_uid: "u1" };
  const first = claimIngestEvent(1, fields, { now: 1_000_000 });
  assert.equal(first.claimed, true);
  assert.equal(first.duplicate, false);

  const second = claimIngestEvent(1, fields, { now: 1_000_500 });
  assert.equal(second.claimed, false);
  assert.equal(second.duplicate, true);

  const afterTtl = claimIngestEvent(1, fields, { now: 1_000_000 + 61_000, ttlMs: 60_000 });
  assert.equal(afterTtl.claimed, true);
  assert.equal(afterTtl.duplicate, false);
});

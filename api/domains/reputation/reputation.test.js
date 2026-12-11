import test from "node:test";
import assert from "node:assert/strict";
import {
  getCircuitThresholds,
  getCircuitHealth,
  evaluateCircuitBreaker,
  classifyBounce,
  ingestBounceEvent,
  shouldRecordTrackingEvent,
  resetTrackingDedupForTests
} from "./index.js";

test("getCircuitThresholds: defaults and env override", () => {
  const prev = {
    CIRCUIT_MIN_DENOM: process.env.CIRCUIT_MIN_DENOM,
    CIRCUIT_HARD_RATE: process.env.CIRCUIT_HARD_RATE,
    CIRCUIT_COMPLAINT_RATE: process.env.CIRCUIT_COMPLAINT_RATE
  };
  try {
    delete process.env.CIRCUIT_MIN_DENOM;
    delete process.env.CIRCUIT_HARD_RATE;
    delete process.env.CIRCUIT_COMPLAINT_RATE;
    assert.deepEqual(getCircuitThresholds(), { minDenom: 5, hardRatePct: 5, complaintRatePct: 0.1 });

    process.env.CIRCUIT_MIN_DENOM = "10";
    process.env.CIRCUIT_HARD_RATE = "8";
    process.env.CIRCUIT_COMPLAINT_RATE = "0.2";
    assert.deepEqual(getCircuitThresholds(), { minDenom: 10, hardRatePct: 8, complaintRatePct: 0.2 });
  } finally {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test("classifyBounce: explicit and SMTP code", () => {
  assert.equal(classifyBounce(null, "complaint"), "complaint");
  assert.equal(classifyBounce("550", "hard"), "hard");
  assert.equal(classifyBounce("450", "soft"), "soft");
  assert.equal(classifyBounce("5.1.1", null), "hard");
  assert.equal(classifyBounce("550", null), "hard");
  assert.equal(classifyBounce("421", null), "soft");
});

test("getCircuitHealth: read-only (no UPDATE/INSERT)", async () => {
  const queries = [];
  const db = {
    async query(sql, params) {
      queries.push({ sql, params });
      if (sql.includes("email_dispatches")) return [[{ cnt: 100 }]];
      if (sql.includes("bounce_events")) return [[{ hard_cnt: 1, soft_cnt: 0, comp_cnt: 0 }]];
      throw new Error("unexpected query: " + sql);
    }
  };
  const health = await getCircuitHealth(db, 42);
  assert.equal(health.circuit_breaker_triggered, false);
  assert.equal(health.hard_bounces, 1);
  assert.ok(queries.every((q) => /^\s*SELECT/i.test(q.sql)), "all queries must be SELECT");
});

test("evaluateCircuitBreaker: freezes on hard rate over threshold", async () => {
  const writes = [];
  const db = {
    async query(sql, params) {
      writes.push({ sql, params });
      if (sql.includes("email_dispatches")) return [[{ cnt: 10 }]];
      if (sql.includes("FROM bounce_events")) return [[{ hard_cnt: 2, soft_cnt: 0, comp_cnt: 0 }]];
      if (sql.includes("UPDATE tenants")) return [{ affectedRows: 1 }];
      if (sql.includes("FROM ops_alerts")) return [[undefined]];
      if (sql.includes("INSERT INTO ops_alerts")) return [{ insertId: 1 }];
      throw new Error("unexpected: " + sql);
    }
  };
  const prev = { ...process.env };
  process.env.CIRCUIT_MIN_DENOM = "5";
  process.env.CIRCUIT_HARD_RATE = "5";
  try {
    // 2/10 = 20% hard > 5%
    const result = await evaluateCircuitBreaker(db, 7);
    assert.equal(result.circuit_breaker_triggered, true);
    assert.ok(writes.some((w) => /UPDATE tenants SET sending_frozen_at/i.test(w.sql)));
    assert.ok(result.pendingNotify?.summary);
  } finally {
    process.env.CIRCUIT_MIN_DENOM = prev.CIRCUIT_MIN_DENOM;
    process.env.CIRCUIT_HARD_RATE = prev.CIRCUIT_HARD_RATE;
    if (prev.CIRCUIT_MIN_DENOM === undefined) delete process.env.CIRCUIT_MIN_DENOM;
    if (prev.CIRCUIT_HARD_RATE === undefined) delete process.env.CIRCUIT_HARD_RATE;
  }
});

test("ingestBounceEvent: hard path uses one connection transaction", async () => {
  const log = [];
  let released = false;
  const conn = {
    async beginTransaction() { log.push("BEGIN"); },
    async commit() { log.push("COMMIT"); },
    async rollback() { log.push("ROLLBACK"); },
    release() { released = true; log.push("RELEASE"); },
    async query(sql, params) {
      log.push(sql.trim().split(/\s+/)[0].toUpperCase() + ":" + (sql.includes("suppressions") ? "suppressions" : sql.includes("reputation_score") ? "reputation" : sql.includes("bounce_events") && sql.includes("INSERT") ? "bounce_events" : sql.includes("sending_frozen") ? "freeze" : sql.includes("ops_alerts") ? "ops" : sql.includes("email_dispatches") ? "dispatches" : sql.includes("FROM bounce_events") ? "bounce_select" : "other"));
      if (sql.includes("email_dispatches")) return [[{ cnt: 100 }]];
      if (sql.includes("FROM bounce_events") && sql.includes("SUM")) return [[{ hard_cnt: 0, soft_cnt: 0, comp_cnt: 0 }]];
      if (sql.includes("FROM ops_alerts")) return [[undefined]];
      return [{ affectedRows: 1, insertId: 1 }];
    }
  };
  const pool = {
    async getConnection() {
      log.push("GET_CONN");
      return conn;
    }
  };

  const result = await ingestBounceEvent(pool, {
    tenantId: 1,
    email: "bad@example.com",
    source: "verp_dsn",
    bounceType: "hard",
    smtpCode: "550",
    diagnosticMessage: "user unknown",
    dispatchUid: "dsp_1",
    rawMessage: null
  });

  assert.equal(result.bounce_type, "hard");
  assert.equal(result.suppressed, true);
  assert.ok(log.includes("BEGIN"));
  assert.ok(log.includes("COMMIT"));
  assert.ok(!log.includes("ROLLBACK"));
  assert.equal(released, true);
  // Order: suppressions + reputation before bounce_events insert, circuit after, then commit
  const beginIdx = log.indexOf("BEGIN");
  const commitIdx = log.indexOf("COMMIT");
  const suppIdx = log.findIndex((x) => x.includes("suppressions"));
  const repIdx = log.findIndex((x) => x.includes("reputation"));
  const evtIdx = log.findIndex((x) => x.includes("bounce_events"));
  assert.ok(beginIdx < suppIdx && suppIdx < evtIdx && evtIdx < commitIdx);
  assert.ok(beginIdx < repIdx && repIdx < commitIdx);
});

test("ingestBounceEvent: failure rolls back", async () => {
  const log = [];
  const conn = {
    async beginTransaction() { log.push("BEGIN"); },
    async commit() { log.push("COMMIT"); },
    async rollback() { log.push("ROLLBACK"); },
    release() { log.push("RELEASE"); },
    async query(sql) {
      if (sql.includes("INSERT INTO bounce_events")) throw new Error("disk full");
      return [{ affectedRows: 1 }];
    }
  };
  const pool = { async getConnection() { return conn; } };
  await assert.rejects(
    () => ingestBounceEvent(pool, {
      tenantId: 1,
      email: "x@y.com",
      bounceType: "hard",
      smtpCode: "550"
    }),
    /disk full/
  );
  assert.ok(log.includes("ROLLBACK"));
  assert.ok(!log.includes("COMMIT"));
  assert.ok(log.includes("RELEASE"));
});

test("shouldRecordTrackingEvent: dedup same uid+IP within window", () => {
  resetTrackingDedupForTests();
  const prev = process.env.TRACKING_DEDUP_WINDOW_MS;
  process.env.TRACKING_DEDUP_WINDOW_MS = "60000";
  try {
    assert.equal(shouldRecordTrackingEvent("open", "dsp_a", "1.2.3.4"), true);
    assert.equal(shouldRecordTrackingEvent("open", "dsp_a", "1.2.3.4"), false);
    assert.equal(shouldRecordTrackingEvent("open", "dsp_a", "9.9.9.9"), true);
    assert.equal(shouldRecordTrackingEvent("click", "dsp_a", "1.2.3.4"), true);
    assert.equal(shouldRecordTrackingEvent("click", "dsp_a", "1.2.3.4"), false);
  } finally {
    if (prev === undefined) delete process.env.TRACKING_DEDUP_WINDOW_MS;
    else process.env.TRACKING_DEDUP_WINDOW_MS = prev;
    resetTrackingDedupForTests();
  }
});

import test from "node:test";
import assert from "node:assert/strict";
import {
  extractIdempotencyKey,
  findIdempotentDispatch,
  recordIdempotentDispatch,
  buildDispatchJobPayload,
  insertAndEnqueueDispatch,
  resetDispatchSchemaFlag
} from "./index.js";

function mockPool(handlers) {
  const log = [];
  return {
    log,
    async query(sql, params = []) {
      const normalized = String(sql).replace(/\s+/g, " ").trim();
      log.push({ sql: normalized, params });
      for (const h of handlers) {
        if (h.match(normalized, params, log)) return h.reply(normalized, params, log);
      }
      throw new Error(`Unexpected query: ${normalized}`);
    }
  };
}

test("extractIdempotencyKey: header preferred over body", () => {
  assert.equal(
    extractIdempotencyKey({
      headers: { "idempotency-key": " hdr-1 " },
      body: { idempotency_key: "body-1" }
    }),
    "hdr-1"
  );
  assert.equal(
    extractIdempotencyKey({ headers: {}, body: { idempotencyKey: "body-2" } }),
    "body-2"
  );
  assert.equal(extractIdempotencyKey({ headers: {}, body: {} }), null);
});

test("buildDispatchJobPayload: never includes mwApiKey", () => {
  const payload = buildDispatchJobPayload({
    dispatchUid: "d1",
    tenantId: 9,
    channelId: 3,
    mode: "transactional",
    subject: "Hi",
    html: "<p>x</p>",
    text: "x",
    fromName: "Acme",
    fromEmail: "a@ex.com",
    recipients: ["b@ex.com"],
    skipVerification: true,
    mwApiKey: "should-be-ignored"
  });
  assert.equal(payload.tenantId, 9);
  assert.equal(payload.dispatchUid, "d1");
  assert.equal("mwApiKey" in payload, false);
  assert.deepEqual(Object.keys(payload).sort(), [
    "channelId",
    "dispatchUid",
    "fromEmail",
    "fromName",
    "html",
    "mode",
    "recipients",
    "skipVerification",
    "subject",
    "tenantId",
    "text"
  ]);
});

test("findIdempotentDispatch: returns prior within TTL window", async () => {
  resetDispatchSchemaFlag();
  const pool = mockPool([
    {
      match: (sql) => /CREATE TABLE IF NOT EXISTS dispatch_idempotency/i.test(sql),
      reply: async () => [{ affectedRows: 0 }]
    },
    {
      match: (sql) => /FROM dispatch_idempotency/i.test(sql),
      reply: async () => [
        [
          {
            dispatch_uid: "uid-abc",
            response_json: JSON.stringify({ dispatch_uid: "uid-abc", status: "queued" }),
            created_at: new Date()
          }
        ]
      ]
    }
  ]);

  const hit = await findIdempotentDispatch(pool, 42, "key-1");
  assert.equal(hit.dispatch_uid, "uid-abc");
  assert.equal(hit.response.status, "queued");
});

test("recordIdempotentDispatch: duplicate key yields replay", async () => {
  resetDispatchSchemaFlag();
  let inserts = 0;
  const pool = mockPool([
    {
      match: (sql) => /CREATE TABLE IF NOT EXISTS dispatch_idempotency/i.test(sql),
      reply: async () => [{ affectedRows: 0 }]
    },
    {
      match: (sql) => /^INSERT INTO dispatch_idempotency/i.test(sql),
      reply: async () => {
        inserts += 1;
        if (inserts === 1) {
          const err = new Error("Duplicate entry");
          err.code = "ER_DUP_ENTRY";
          err.errno = 1062;
          throw err;
        }
        return [{ affectedRows: 1 }];
      }
    },
    {
      match: (sql) => /FROM dispatch_idempotency/i.test(sql),
      reply: async () => [
        [{ dispatch_uid: "winner-uid", response_json: { dispatch_uid: "winner-uid", status: "queued" }, created_at: new Date() }]
      ]
    }
  ]);

  const result = await recordIdempotentDispatch(pool, 7, "same-key", "loser-uid", { dispatch_uid: "loser-uid" });
  assert.equal(result.replay, true);
  assert.equal(result.existing.dispatch_uid, "winner-uid");
});

test("insertAndEnqueueDispatch: queue failure marks failed and rethrows", async () => {
  const pool = mockPool([
    {
      match: (sql) => /^INSERT INTO email_dispatches/i.test(sql),
      reply: async () => [{ affectedRows: 1 }]
    },
    {
      match: (sql) => /^UPDATE email_dispatches SET status="failed"/i.test(sql),
      reply: async () => [{ affectedRows: 1 }]
    }
  ]);
  const queue = {
    async add() {
      throw new Error("redis down");
    }
  };

  await assert.rejects(
    () =>
      insertAndEnqueueDispatch(pool, queue, {
        tenantId: 1,
        mode: "transactional",
        subject: "s",
        recipientCount: 1,
        fromName: "n",
        fromEmail: "f@ex.com",
        recipients: ["t@ex.com"]
      }),
    /redis down/
  );

  assert.ok(pool.log.some((e) => /status="failed"/i.test(e.sql)));
  const addCall = queue;
  assert.ok(addCall);
});

test("insertAndEnqueueDispatch: job data has tenantId and no mwApiKey", async () => {
  const pool = mockPool([
    {
      match: (sql) => /^INSERT INTO email_dispatches/i.test(sql),
      reply: async (_sql, params) => {
        assert.equal(params[0], 55);
        return [{ affectedRows: 1 }];
      }
    }
  ]);
  let added = null;
  const queue = {
    async add(name, data) {
      added = { name, data };
      return { id: "1" };
    }
  };

  const { dispatchUid, jobData } = await insertAndEnqueueDispatch(pool, queue, {
    tenantId: 55,
    dispatchUid: "fixed-uid",
    mode: "campaign",
    subject: "Hello",
    recipientCount: 2,
    html: "<b>x</b>",
    text: "x",
    fromName: "T",
    fromEmail: "t@ex.com",
    recipients: ["a@ex.com", "b@ex.com"],
    skipVerification: false
  });

  assert.equal(dispatchUid, "fixed-uid");
  assert.equal(added.name, "dispatch-email");
  assert.equal(jobData.tenantId, 55);
  assert.equal("mwApiKey" in jobData, false);
  assert.equal("mwApiKey" in added.data, false);
});

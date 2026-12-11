import test from "node:test";
import assert from "node:assert/strict";
import {
  parseEndpointEvents,
  deliverToEndpoint,
  dispatchTenantWebhooks
} from "./deliver.js";

function mockPool() {
  const inserts = [];
  return {
    inserts,
    async query(sql, params = []) {
      const s = String(sql);
      if (/INSERT INTO webhook_deliveries/i.test(s)) {
        inserts.push(params);
        return [{ affectedRows: 1 }];
      }
      throw new Error(`Unexpected query: ${s}`);
    }
  };
}

test("parseEndpointEvents: array, JSON string, corrupt", () => {
  assert.deepEqual(parseEndpointEvents(["a", "*"]), ["a", "*"]);
  assert.deepEqual(parseEndpointEvents('["hard_bounce"]'), ["hard_bounce"]);
  assert.deepEqual(parseEndpointEvents("{not-json"), []);
  assert.deepEqual(parseEndpointEvents(null), []);
});

test("deliverToEndpoint: signs and records delivery on 200", async () => {
  const pool = mockPool();
  const ep = {
    id: 7,
    url: "https://hooks.example/ok",
    signing_secret: "whsec_testsecret",
    tenant_id: 2
  };
  let sawHeaders = null;
  const result = await deliverToEndpoint(pool, ep, "test.ping", { message: "hi" }, {
    validateUrl: async (url) => ({ ok: true, url }),
    fetchFn: async (_url, init) => {
      sawHeaders = init.headers;
      return {
        status: 200,
        async text() {
          return "ok";
        }
      };
    }
  });
  assert.equal(result.ok, true);
  assert.equal(result.status, 200);
  assert.equal(pool.inserts.length, 1);
  assert.equal(pool.inserts[0][1], 7);
  assert.ok(String(sawHeaders["X-SendEmail-Signature"]).includes("v1="));
  assert.equal(sawHeaders["X-SendEmail-Event"], "test.ping");
});

test("deliverToEndpoint: failure still writes delivery row", async () => {
  const pool = mockPool();
  const ep = { id: 3, url: "https://hooks.example/fail", signing_secret: "sec", tenant_id: 1 };
  const result = await deliverToEndpoint(pool, ep, "hard_bounce", { email: "a@b.com" }, {
    validateUrl: async (url) => ({ ok: true, url }),
    fetchFn: async () => {
      throw new Error("ECONNREFUSED");
    }
  });
  assert.equal(result.ok, false);
  assert.equal(result.status, 0);
  assert.match(result.response, /ECONNREFUSED/);
  assert.equal(pool.inserts.length, 1);
  assert.equal(pool.inserts[0][3], "a@b.com");
});

test("dispatchTenantWebhooks: endpointId filters to one endpoint", async () => {
  const calls = [];
  const pool = {
    async query(sql, params) {
      if (/FROM webhook_endpoints/i.test(sql)) {
        assert.ok(/AND id=\?/i.test(sql), "must filter by endpoint id");
        assert.deepEqual(params, [99, 5]);
        return [
          [
            {
              id: 5,
              url: "https://only.example/hook",
              signing_secret: "sec",
              events: '["*"]',
              tenant_id: 99
            }
          ]
        ];
      }
      if (/INSERT INTO webhook_deliveries/i.test(sql)) {
        calls.push(params);
        return [{}];
      }
      throw new Error(sql);
    }
  };

  const out = await dispatchTenantWebhooks(
    pool,
    99,
    "test.ping",
    { message: "x" },
    {
      endpointId: 5,
      retry: false,
      validateUrl: async (url) => ({ ok: true, url }),
      fetchFn: async () => ({ status: 204, async text() { return ""; } })
    }
  );
  assert.equal(out.attempted, 1);
  assert.equal(out.results[0].endpointId, 5);
  assert.equal(out.results[0].ok, true);
  assert.equal(calls.length, 1);
});

test("dispatchTenantWebhooks: skips unsubscribed event filters; parallel allSettled", async () => {
  const fetched = [];
  const pool = {
    async query(sql, params) {
      if (/FROM webhook_endpoints/i.test(sql)) {
        return [
          [
            {
              id: 1,
              url: "https://a.example/h",
              signing_secret: "s1",
              events: '["hard_bounce"]',
              tenant_id: 1
            },
            {
              id: 2,
              url: "https://b.example/h",
              signing_secret: "s2",
              events: '["*"]',
              tenant_id: 1
            },
            {
              id: 3,
              url: "https://c.example/h",
              signing_secret: "s3",
              events: "NOT_JSON{{{",
              tenant_id: 1
            }
          ]
        ];
      }
      if (/INSERT INTO webhook_deliveries/i.test(sql)) return [{}];
      throw new Error(sql);
    }
  };

  const out = await dispatchTenantWebhooks(
    pool,
    1,
    "delivered",
    { email: "z@z.com" },
    {
      retry: false,
      validateUrl: async (url) => ({ ok: true, url }),
      fetchFn: async (url) => {
        fetched.push(url);
        return { status: 200, async text() { return "ok"; } };
      }
    }
  );
  // id1 filters hard_bounce only → skip; id2 *; id3 corrupt events → treat as [] → subscribe all
  assert.equal(out.attempted, 2);
  assert.deepEqual(fetched.sort(), ["https://b.example/h", "https://c.example/h"].sort());
});

import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { registerDirectusOpsRoutes } from "./routes_directus_ops.js";

function createMockPool({ tenant } = {}) {
  const state = {
    tenant: tenant ? { ...tenant } : null,
    ledger: [],
    audits: [],
  };
  async function query(sql, params = []) {
    const text = String(sql);
    if (text.includes("FROM superadmin_audit_logs WHERE details LIKE")) return [state.audits];
    if (text.includes("FROM tenants WHERE id=? FOR UPDATE")) {
      return [state.tenant && Number(state.tenant.id) === Number(params[0]) ? [state.tenant] : []];
    }
    if (text.startsWith("UPDATE tenants SET credit_balance")) {
      if (state.tenant) state.tenant.credit_balance = params[0];
      return [{ affectedRows: 1 }];
    }
    if (text.startsWith("INSERT INTO credit_ledger")) {
      state.ledger.push(params);
      return [{ insertId: 1 }];
    }
    if (text.startsWith("INSERT INTO superadmin_audit_logs")) {
      state.audits.push({ details: params[3], actor_email: params[0] });
      return [{ insertId: 1 }];
    }
    if (text.includes("COUNT(*) FROM tenants")) {
      return [[{ total_tenants: 1, frozen_tenants: 0, total_emails_dispatched: 0, gross_revenue_paid: 0 }]];
    }
    if (text.includes("FROM tenants ORDER BY")) return [[]];
    if (text.includes("FROM superadmin_audit_logs ORDER BY")) return [[]];
    if (text.includes("FROM quota_reset_logs")) return [[]];
    throw new Error(`unexpected sql: ${text}`);
  }
  const conn = {
    query,
    beginTransaction: async () => {},
    commit: async () => {},
    rollback: async () => {},
    release: () => {},
  };
  return { state, getConnection: async () => conn, query };
}

async function withServer(pool, fn) {
  const app = express();
  app.use(express.json());
  registerDirectusOpsRoutes(app, pool);
  const server = app.listen(0);
  const { port } = server.address();
  try {
    return await fn(port);
  } finally {
    await new Promise((r) => server.close(r));
  }
}

async function req(port, path, { method = "GET", headers = {}, body } = {}) {
  const res = await fetch(`http://127.0.0.1:${port}${path}`, {
    method,
    headers: { "Content-Type": "application/json", ...headers },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json };
}

test("internal ops: missing DIRECTUS_OPS_SECRET → 503", async () => {
  const prev = process.env.DIRECTUS_OPS_SECRET;
  delete process.env.DIRECTUS_OPS_SECRET;
  try {
    await withServer(createMockPool(), async (port) => {
      const { status, json } = await req(port, "/api/v1/internal/directus-ops/health", {
        headers: { "x-directus-ops-secret": "anything" },
      });
      assert.equal(status, 503);
      assert.equal(json.error, "DIRECTUS_OPS_SECRET_NOT_CONFIGURED");
    });
  } finally {
    if (prev === undefined) delete process.env.DIRECTUS_OPS_SECRET;
    else process.env.DIRECTUS_OPS_SECRET = prev;
  }
});

test("internal ops: bad secret → 401", async () => {
  const prev = process.env.DIRECTUS_OPS_SECRET;
  process.env.DIRECTUS_OPS_SECRET = "correct-ops-secret-value";
  try {
    await withServer(createMockPool(), async (port) => {
      const { status, json } = await req(port, "/api/v1/internal/directus-ops/health", {
        headers: { "x-directus-ops-secret": "wrong-ops-secret-value" },
      });
      assert.equal(status, 401);
      assert.equal(json.error, "INVALID_DIRECTUS_OPS_SECRET");
    });
  } finally {
    if (prev === undefined) delete process.env.DIRECTUS_OPS_SECRET;
    else process.env.DIRECTUS_OPS_SECRET = prev;
  }
});

test("internal ops: Editor/public session or missing header cannot call endpoints", async () => {
  const prev = process.env.DIRECTUS_OPS_SECRET;
  process.env.DIRECTUS_OPS_SECRET = "correct-ops-secret-value";
  try {
    await withServer(createMockPool(), async (port) => {
      const noHeader = await req(port, "/api/v1/internal/directus-ops/health");
      assert.equal(noHeader.status, 401);
      const sessionLike = await req(port, "/api/v1/internal/directus-ops/commands", {
        method: "POST",
        headers: { cookie: "se_session=editor-or-public" },
        body: { action: "add_credits", tenant_id: 1, actor_email: "editor@example.com", command_uid: "x" },
      });
      assert.equal(sessionLike.status, 401);
      const adminSecret = await req(port, "/api/v1/internal/directus-ops/health", {
        headers: { "x-admin-secret": "correct-ops-secret-value" },
      });
      assert.equal(adminSecret.status, 401);
    });
  } finally {
    if (prev === undefined) delete process.env.DIRECTUS_OPS_SECRET;
    else process.env.DIRECTUS_OPS_SECRET = prev;
  }
});

test("internal ops: credit command writes ledger; replay is idempotent; missing tenant 404", async () => {
  const prevSecret = process.env.DIRECTUS_OPS_SECRET;
  const prevToken = process.env.DIRECTUS_OPS_TOKEN;
  process.env.DIRECTUS_OPS_SECRET = "correct-ops-secret-value";
  delete process.env.DIRECTUS_OPS_TOKEN;
  const pool = createMockPool({
    tenant: { id: 4, credit_balance: 20, monthly_quota: 1000, reputation_score: 90 },
  });
  try {
    await withServer(pool, async (port) => {
      const headers = { "x-directus-ops-secret": "correct-ops-secret-value" };
      const first = await req(port, "/api/v1/internal/directus-ops/commands", {
        method: "POST",
        headers,
        body: {
          command_uid: "route-cmd-1",
          action: "add_credits",
          tenant_id: 4,
          add_credits: 15,
          actor_email: "hahanet01@gmail.com",
        },
      });
      assert.equal(first.status, 200);
      assert.equal(first.json.idempotent, false);
      assert.equal(pool.state.ledger.length, 1);

      const replay = await req(port, "/api/v1/internal/directus-ops/commands", {
        method: "POST",
        headers,
        body: {
          command_uid: "route-cmd-1",
          action: "add_credits",
          tenant_id: 4,
          add_credits: 15,
          actor_email: "hahanet01@gmail.com",
        },
      });
      assert.equal(replay.status, 200);
      assert.equal(replay.json.idempotent, true);
      assert.equal(pool.state.ledger.length, 1);

      const missing = await req(port, "/api/v1/internal/directus-ops/commands", {
        method: "POST",
        headers,
        body: {
          command_uid: "route-cmd-missing",
          action: "freeze",
          tenant_id: 404,
          actor_email: "hahanet01@gmail.com",
        },
      });
      assert.equal(missing.status, 404);
      assert.equal(missing.json.error, "TENANT_NOT_FOUND");
    });
  } finally {
    if (prevSecret === undefined) delete process.env.DIRECTUS_OPS_SECRET;
    else process.env.DIRECTUS_OPS_SECRET = prevSecret;
    if (prevToken === undefined) delete process.env.DIRECTUS_OPS_TOKEN;
    else process.env.DIRECTUS_OPS_TOKEN = prevToken;
  }
});

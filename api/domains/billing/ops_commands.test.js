import test from "node:test";
import assert from "node:assert/strict";
import { processOpsCommand, normalizeOpsCommand } from "./ops_commands.js";
import {
  projectTenantRow,
  projectQuotaResetRow,
  tenantProjectionSql,
  kpiProjectionSql,
  TENANT_SECRET_COLUMNS,
} from "./ops_projections.js";

function createMockPool({ tenant, processed = [] } = {}) {
  const state = {
    tenant: tenant ? { ...tenant } : null,
    ledger: [],
    audits: [...processed],
    queries: [],
  };

  async function query(sql, params = []) {
    state.queries.push({ sql, params });
    const text = String(sql);
    if (text.includes("FROM superadmin_audit_logs WHERE details LIKE")) {
      return [state.audits];
    }
    if (text.includes("FROM tenants WHERE id=? FOR UPDATE")) {
      return [state.tenant && Number(state.tenant.id) === Number(params[0]) ? [state.tenant] : []];
    }
    if (text.startsWith("UPDATE tenants SET credit_balance")) {
      if (state.tenant) state.tenant.credit_balance = params[0];
      return [{ affectedRows: state.tenant ? 1 : 0 }];
    }
    if (text.startsWith("UPDATE tenants SET monthly_quota")) {
      if (state.tenant) state.tenant.monthly_quota = params[0];
      return [{ affectedRows: state.tenant ? 1 : 0 }];
    }
    if (text.startsWith("UPDATE tenants SET sending_frozen_at=NOW()")) {
      if (state.tenant) {
        state.tenant.sending_frozen_at = "now";
        state.tenant.freeze_reason = params[0];
      }
      return [{ affectedRows: 1 }];
    }
    if (text.includes("sending_frozen_at=NULL")) {
      if (state.tenant) {
        state.tenant.sending_frozen_at = null;
        state.tenant.freeze_reason = null;
      }
      return [{ affectedRows: 1 }];
    }
    if (text.startsWith("INSERT INTO credit_ledger")) {
      state.ledger.push({
        tenant_id: params[0],
        delta: params[1],
        balance_after: params[2],
        reason: params[3],
        ref_uid: params[4],
      });
      return [{ insertId: state.ledger.length }];
    }
    if (text.startsWith("INSERT INTO superadmin_audit_logs")) {
      state.audits.push({
        id: state.audits.length + 1,
        actor_email: params[0],
        target_tenant_id: params[1],
        action: params[2],
        details: params[3],
      });
      return [{ insertId: state.audits.length }];
    }
    throw new Error(`unexpected sql: ${text}`);
  }

  const conn = {
    query,
    beginTransaction: async () => {},
    commit: async () => {},
    rollback: async () => {},
    release: () => {},
  };

  return {
    state,
    getConnection: async () => conn,
    query,
  };
}

test("projection SQL uses whitelist and never SELECT *", () => {
  const sql = tenantProjectionSql();
  assert.equal(sql.includes("SELECT *"), false);
  for (const secret of TENANT_SECRET_COLUMNS) {
    assert.equal(sql.includes(secret), false);
  }
  assert.equal(kpiProjectionSql().includes("SELECT *"), false);
});

test("projectTenantRow drops secret columns", () => {
  const row = projectTenantRow({
    id: 7,
    name: "Acme",
    email: "owner@example.com",
    api_token: "secret-token",
    mw_api_key: "mw-secret",
    mw_customer_uid: "mw-uid",
    credit_balance: 10,
  });
  assert.equal(row.id, 7);
  assert.equal(row.api_token, undefined);
  assert.equal(row.mw_api_key, undefined);
  assert.equal(row.mw_customer_uid, undefined);
});

test("quota_reset_logs details_json emails are redacted", () => {
  const projected = projectQuotaResetRow({
    id: 1,
    cycle_key: "2026-12",
    tenants_reset_count: 2,
    total_quota_cleared: 10,
    executed_at: "2026-12-01",
    details_json: JSON.stringify({ tenants: [{ email: "hidden@example.com", used: 3 }] }),
  });
  assert.equal(projected.details_json, undefined);
  assert.match(projected.details_redacted, /\[redacted-email\]/);
  assert.equal(projected.details_redacted.includes("hidden@example.com"), false);
});

test("normalizeOpsCommand defaults add_credits to 5000", () => {
  const cmd = normalizeOpsCommand({
    command_uid: "cmd-1",
    action: "add_credits",
    tenant_id: 3,
    actor_email: "ops@example.com",
  });
  assert.equal(cmd.add_credits, 5000);
});

test("processOpsCommand writes credit_ledger and audit with actor email", async () => {
  const pool = createMockPool({
    tenant: { id: 3, credit_balance: 100, monthly_quota: 1000, reputation_score: 90 },
  });
  const result = await processOpsCommand(pool, {
    command_uid: "cmd-ledger-1",
    action: "add_credits",
    tenant_id: 3,
    add_credits: 250,
    actor_email: "hahanet01@gmail.com",
    reason: "manual top-up",
  });
  assert.equal(result.ok, true);
  assert.equal(result.idempotent, false);
  assert.equal(pool.state.tenant.credit_balance, 350);
  assert.equal(pool.state.ledger.length, 1);
  assert.equal(pool.state.ledger[0].delta, 250);
  assert.equal(pool.state.ledger[0].ref_uid, "cmd-ledger-1");
  assert.equal(pool.state.audits[0].actor_email, "hahanet01@gmail.com");
});

test("processOpsCommand missing tenant → 404", async () => {
  const pool = createMockPool({ tenant: null });
  await assert.rejects(
    () =>
      processOpsCommand(pool, {
        command_uid: "cmd-missing",
        action: "freeze",
        tenant_id: 99,
        actor_email: "hahanet01@gmail.com",
      }),
    (err) => err.status === 404 && err.payload.error === "TENANT_NOT_FOUND"
  );
  assert.equal(pool.state.ledger.length, 0);
  assert.equal(pool.state.audits.length, 0);
});

test("processOpsCommand replay is idempotent and does not add credits twice", async () => {
  const pool = createMockPool({
    tenant: { id: 3, credit_balance: 100, monthly_quota: 1000, reputation_score: 90 },
  });
  const payload = {
    command_uid: "cmd-replay-1",
    action: "add_credits",
    tenant_id: 3,
    add_credits: 5000,
    actor_email: "hahanet01@gmail.com",
  };
  const first = await processOpsCommand(pool, payload);
  const second = await processOpsCommand(pool, payload);
  assert.equal(first.idempotent, false);
  assert.equal(second.idempotent, true);
  assert.equal(pool.state.tenant.credit_balance, 5100);
  assert.equal(pool.state.ledger.length, 1);
  assert.equal(pool.state.audits.length, 1);
});

import {
  directusOpsRequest,
  isDirectusOpsSyncConfigured,
  upsertDirectusItem,
} from "../../lib/directus_ops_client.js";
import { loadProjectionSnapshot } from "./ops_projections.js";
import { processOpsCommand } from "./ops_commands.js";

async function resolveActorEmail(command) {
  if (command.actor_email && String(command.actor_email).includes("@")) {
    return String(command.actor_email).trim();
  }
  const userId = command.user_created;
  if (!userId) return "";
  try {
    const data = await directusOpsRequest("GET", `/users/${encodeURIComponent(userId)}`, {
      searchParams: { fields: "email" },
    });
    return String(data?.data?.email || "").trim();
  } catch {
    return "";
  }
}

export async function syncOpsProjections(pool) {
  if (!isDirectusOpsSyncConfigured()) {
    return { ok: false, skipped: true, reason: "DIRECTUS_OPS_NOT_CONFIGURED" };
  }
  const snap = await loadProjectionSnapshot(pool);
  await upsertDirectusItem("saas_ops_kpis", 1, snap.kpis);
  for (const tenant of snap.tenants) {
    await upsertDirectusItem("saas_tenants", tenant.id, {
      ...tenant,
      synced_at: snap.kpis.synced_at,
    });
  }
  for (const audit of snap.audits) {
    await upsertDirectusItem("saas_audit_logs", audit.id, audit);
  }
  for (const log of snap.quota_reset_logs) {
    await upsertDirectusItem("saas_quota_reset_logs", log.id, log);
  }
  return {
    ok: true,
    tenants: snap.tenants.length,
    audits: snap.audits.length,
    quota_reset_logs: snap.quota_reset_logs.length,
  };
}

async function markCommand(id, patch) {
  await directusOpsRequest("PATCH", `/items/saas_ops_commands/${encodeURIComponent(id)}`, {
    body: patch,
  });
}

export async function processPendingDirectusCommands(pool) {
  if (!isDirectusOpsSyncConfigured()) {
    return { ok: false, skipped: true, processed: 0 };
  }
  const list = await directusOpsRequest("GET", "/items/saas_ops_commands", {
    searchParams: {
      filter: JSON.stringify({ status: { _eq: "pending" } }),
      limit: "20",
      sort: "date_created",
      fields: "id,command_uid,action,tenant_id,add_credits,new_quota,reason,actor_email,status,user_created",
    },
  });
  const rows = Array.isArray(list?.data) ? list.data : [];
  const results = [];
  for (const row of rows) {
    const commandUid = String(row.command_uid || row.id || "").trim();
    try {
      const actorEmail = await resolveActorEmail(row);
      const result = await processOpsCommand(pool, {
        command_uid: commandUid,
        action: row.action,
        tenant_id: row.tenant_id,
        add_credits: row.add_credits,
        new_quota: row.new_quota,
        reason: row.reason,
        actor_email: actorEmail,
      });
      await markCommand(row.id, {
        status: "accepted",
        error_message: null,
        result_json: JSON.stringify(result),
        processed_at: new Date().toISOString(),
        actor_email: actorEmail,
        command_uid: commandUid,
      });
      results.push({ id: row.id, ok: true, idempotent: result.idempotent });
    } catch (e) {
      await markCommand(row.id, {
        status: "failed",
        error_message: String(e.payload?.error || e.message || "PROCESS_FAILED").slice(0, 255),
        processed_at: new Date().toISOString(),
      }).catch(() => {});
      results.push({ id: row.id, ok: false, error: e.payload?.error || e.message });
    }
  }
  if (results.some((r) => r.ok)) {
    await syncOpsProjections(pool).catch((e) => {
      console.error("[directus-ops] projection sync after commands failed:", e.message);
    });
  }
  return { ok: true, processed: results.length, results };
}

export async function runDirectusOpsTick(pool) {
  const pending = await processPendingDirectusCommands(pool);
  const sync = await syncOpsProjections(pool);
  return { pending, sync };
}

let loopStarted = false;

export function startDirectusOpsLoop(pool) {
  if (loopStarted) return;
  if (process.env.DIRECTUS_OPS_DISABLE_LOOP === "1") return;
  if (!isDirectusOpsSyncConfigured()) return;
  loopStarted = true;
  const intervalMs = Math.max(5000, Number(process.env.DIRECTUS_OPS_POLL_MS || 15000));
  const tick = () => {
    runDirectusOpsTick(pool).catch((e) => {
      console.error("[directus-ops] tick failed:", e.message);
    });
  };
  tick();
  setInterval(tick, intervalMs).unref?.();
}

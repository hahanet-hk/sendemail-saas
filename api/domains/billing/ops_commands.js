const ALLOWED_ACTIONS = new Set(["add_credits", "set_quota", "freeze", "unfreeze"]);
const DEFAULT_ADD_CREDITS = 5000;

function httpError(status, error, extra = {}) {
  const err = new Error(error);
  err.status = status;
  err.payload = { error, ...extra };
  return err;
}

function normalizeActorEmail(value) {
  const email = String(value || "").trim().toLowerCase();
  if (!email || !email.includes("@")) {
    throw httpError(400, "ACTOR_EMAIL_REQUIRED");
  }
  return email;
}

function parseDetails(raw) {
  if (!raw) return {};
  if (typeof raw === "object") return raw;
  try {
    return JSON.parse(String(raw));
  } catch {
    return {};
  }
}

async function findProcessedCommand(conn, commandUid) {
  const [rows] = await conn.query(
    "SELECT id, actor_email, target_tenant_id, action, details FROM superadmin_audit_logs WHERE details LIKE ? ORDER BY id DESC LIMIT 20",
    [`%${commandUid}%`]
  );
  for (const row of rows || []) {
    const details = parseDetails(row.details);
    if (details.command_uid === commandUid) return row;
  }
  return null;
}

export function normalizeOpsCommand(input = {}) {
  const action = String(input.action || "").trim();
  if (!ALLOWED_ACTIONS.has(action)) {
    throw httpError(400, "INVALID_OPS_ACTION");
  }
  const tenantId = Number(input.tenant_id);
  if (!Number.isInteger(tenantId) || tenantId <= 0) {
    throw httpError(400, "TENANT_ID_REQUIRED");
  }
  const commandUid = String(input.command_uid || "").trim();
  if (!commandUid) {
    throw httpError(400, "COMMAND_UID_REQUIRED");
  }
  let addCredits = input.add_credits;
  if (action === "add_credits") {
    if (addCredits === undefined || addCredits === null || addCredits === "") {
      addCredits = DEFAULT_ADD_CREDITS;
    }
    addCredits = Number(addCredits);
    if (!Number.isFinite(addCredits) || addCredits === 0) {
      throw httpError(400, "ADD_CREDITS_REQUIRED");
    }
  } else {
    addCredits = 0;
  }
  let newQuota = input.new_quota;
  if (action === "set_quota") {
    newQuota = Number(newQuota);
    if (!Number.isInteger(newQuota) || newQuota <= 0) {
      throw httpError(400, "NEW_QUOTA_REQUIRED");
    }
  } else {
    newQuota = null;
  }
  return {
    command_uid: commandUid.slice(0, 64),
    action,
    tenant_id: tenantId,
    add_credits: addCredits,
    new_quota: newQuota,
    reason: String(input.reason || "").slice(0, 255) || `Directus ops ${action}`,
    actor_email: normalizeActorEmail(input.actor_email),
  };
}

/**
 * Apply a Directus ops command.
 * Transaction + tenant existence + credit_ledger + audit with real actor email.
 * Replay of the same command_uid is idempotent and does not add credits again.
 */
export async function processOpsCommand(pool, rawCommand) {
  const command = normalizeOpsCommand(rawCommand);
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const already = await findProcessedCommand(conn, command.command_uid);
    if (already) {
      await conn.commit();
      return {
        ok: true,
        idempotent: true,
        command_uid: command.command_uid,
        target_tenant_id: command.tenant_id,
        action: command.action,
      };
    }

    const [[tenant]] = await conn.query(
      "SELECT id, credit_balance, monthly_quota, reputation_score, sending_frozen_at FROM tenants WHERE id=? FOR UPDATE",
      [command.tenant_id]
    );
    if (!tenant) {
      await conn.rollback();
      throw httpError(404, "TENANT_NOT_FOUND", { target_tenant_id: command.tenant_id });
    }

    if (command.action === "freeze") {
      await conn.query("UPDATE tenants SET sending_frozen_at=NOW(), freeze_reason=? WHERE id=?", [
        command.reason || "Directus ops freeze",
        command.tenant_id,
      ]);
    } else if (command.action === "unfreeze") {
      await conn.query(
        "UPDATE tenants SET sending_frozen_at=NULL, freeze_reason=NULL, reputation_score=GREATEST(reputation_score, 85) WHERE id=?",
        [command.tenant_id]
      );
    } else if (command.action === "add_credits") {
      const delta = Number(command.add_credits);
      const newBal = Math.max(0, Number(tenant.credit_balance) + delta);
      await conn.query("UPDATE tenants SET credit_balance=? WHERE id=?", [newBal, command.tenant_id]);
      await conn.query(
        "INSERT INTO credit_ledger (tenant_id, delta, balance_after, reason, ref_uid) VALUES (?,?,?,?,?)",
        [
          command.tenant_id,
          delta,
          newBal,
          `Directus ops credits ${delta > 0 ? "+" : ""}${delta}`.slice(0, 120),
          command.command_uid,
        ]
      );
    } else if (command.action === "set_quota") {
      await conn.query("UPDATE tenants SET monthly_quota=? WHERE id=?", [
        command.new_quota,
        command.tenant_id,
      ]);
    }

    await conn.query(
      "INSERT INTO superadmin_audit_logs (actor_email, target_tenant_id, action, details) VALUES (?,?,?,?)",
      [
        command.actor_email,
        command.tenant_id,
        command.action,
        JSON.stringify({
          command_uid: command.command_uid,
          reason: command.reason,
          add_credits: command.add_credits || undefined,
          new_quota: command.new_quota || undefined,
        }),
      ]
    );

    await conn.commit();
    return {
      ok: true,
      idempotent: false,
      command_uid: command.command_uid,
      target_tenant_id: command.tenant_id,
      action: command.action,
    };
  } catch (e) {
    try {
      await conn.rollback();
    } catch {
      /* ignore */
    }
    throw e;
  } finally {
    conn.release();
  }
}

export { DEFAULT_ADD_CREDITS, ALLOWED_ACTIONS };

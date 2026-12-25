import { requireDirectusOpsSecret } from "./domains/billing/ops_secret.js";
import { processOpsCommand } from "./domains/billing/ops_commands.js";
import {
  processPendingDirectusCommands,
  syncOpsProjections,
} from "./domains/billing/ops_sync.js";
import { loadProjectionSnapshot } from "./domains/billing/ops_projections.js";

function sendError(res, err) {
  const status = err.status || 500;
  return res.status(status).json(err.payload || { error: err.message || "INTERNAL_SERVER_ERROR" });
}

/**
 * Internal Directus ops endpoints. Nginx must deny these on public www/app hosts.
 * Auth is DIRECTUS_OPS_SECRET only (not session, not SAAS_ADMIN_SECRET).
 */
export function registerDirectusOpsRoutes(app, pool) {
  app.use("/api/v1/internal/directus-ops", requireDirectusOpsSecret);

  app.get("/api/v1/internal/directus-ops/health", (_req, res) => {
    res.json({ ok: true, service: "directus-ops" });
  });

  app.get("/api/v1/internal/directus-ops/snapshot", async (_req, res) => {
    const snap = await loadProjectionSnapshot(pool);
    res.json(snap);
  });

  app.post("/api/v1/internal/directus-ops/sync-projections", async (_req, res) => {
    const result = await syncOpsProjections(pool);
    res.json(result);
  });

  app.post("/api/v1/internal/directus-ops/process-pending", async (_req, res) => {
    const result = await processPendingDirectusCommands(pool);
    res.json(result);
  });

  app.post("/api/v1/internal/directus-ops/commands", async (req, res) => {
    try {
      const result = await processOpsCommand(pool, req.body || {});
      if (result.ok && !result.idempotent) {
        syncOpsProjections(pool).catch((e) => {
          console.error("[directus-ops] projection sync failed:", e.message);
        });
      }
      res.json(result);
    } catch (e) {
      sendError(res, e);
    }
  });
}

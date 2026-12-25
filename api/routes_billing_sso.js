import crypto from "node:crypto";
import { SettingsVault } from "./lib/settings_vault.js";
import { getRuntimeSetting } from "./lib/runtime_settings.js";
import {
  TOPUP_PACKAGES,
  getPriceByCurrency,
  fulfillPaidOrder,
  timingSafeEqualString,
  isSuperAdmin,
  processOpsCommand
} from "./domains/billing/index.js";
import { createAirwallexWebhookVerifier } from "./routes_billing_oauth_live.js";

export { timingSafeEqualString, isSuperAdmin };

export function registerBillingAndSsoRoutes(app, pool, auth, redisConfig) {
  const vault = redisConfig ? new SettingsVault(pool, redisConfig) : null;
  const verifyAirwallexWebhook = createAirwallexWebhookVerifier(vault);

  // 1. SSO 統一身分中樞端點（唯一註冊；oauth_live 不再重複 providers/authorize）
  app.get("/api/v1/auth/sso/providers", async (_req, res) => {
    const gid = await getRuntimeSetting("google_client_id", { vault });
    const ghid = await getRuntimeSetting("github_client_id", { vault });
    res.json({
      hub: "global_auth",
      providers: [
        {
          id: "google",
          name: "Google Workspace / Gmail SSO",
          enabled: Boolean(gid),
          authorize_url: "/api/v1/auth/sso/authorize?provider=google"
        },
        {
          id: "github",
          name: "GitHub Developer SSO",
          enabled: Boolean(ghid),
          authorize_url: "/api/v1/auth/sso/authorize?provider=github"
        },
        {
          id: "global_sso",
          name: "Unified Portal SSO (One-Click)",
          enabled: Boolean(process.env.SSO_HUB_SHARED_SECRET),
          authorize_url: "/api/v1/auth/sso/exchange"
        }
      ]
    });
  });

  app.get("/api/v1/auth/sso/authorize", async (req, res) => {
    const provider = String(req.query.provider || "google");
    const redirectUri = encodeURIComponent(
      process.env.SSO_REDIRECT_URI || "https://app.sendemail.ai/api/v1/auth/sso/callback"
    );
    if (provider === "google") {
      const cid = await getRuntimeSetting("google_client_id", { vault });
      if (cid) {
        return res.redirect(
          `https://accounts.google.com/o/oauth2/v2/auth?client_id=${cid}&redirect_uri=${redirectUri}&response_type=code&scope=openid%20email%20profile&state=google`
        );
      }
    }
    if (provider === "github") {
      const cid = await getRuntimeSetting("github_client_id", { vault });
      if (cid) {
        return res.redirect(
          `https://github.com/login/oauth/authorize?client_id=${cid}&redirect_uri=${redirectUri}&scope=user:email&state=github`
        );
      }
    }
    res.status(200).json({
      provider,
      mode: "global_auth_federated",
      message:
        "請透過受信任 Hub 以 header x-sso-hub-secret 呼叫 POST /api/v1/auth/sso/exchange（禁止客戶端自報 email 登入）。"
    });
  });

  app.post("/api/v1/auth/sso/exchange", async (req, res) => {
    const hubSecret = process.env.SSO_HUB_SHARED_SECRET;
    if (!hubSecret) {
      return res.status(503).json({ error: "SSO_HUB_NOT_CONFIGURED" });
    }
    const provided = String(req.headers["x-sso-hub-secret"] || "");
    if (!timingSafeEqualString(provided, hubSecret)) {
      return res.status(401).json({ error: "INVALID_SSO_HUB_SECRET" });
    }

    const { provider, provider_uid, email, name } = req.body || {};
    const normEmail = String(email || "").trim().toLowerCase();
    const prov = ["google", "github", "global_sso"].includes(provider) ? provider : "global_sso";
    if (!normEmail || !normEmail.includes("@")) {
      return res.status(400).json({ error: "INVALID_SSO_PROFILE", message: "SSO 回傳缺少有效 Email。" });
    }

    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      let [[gUser]] = await conn.query(
        "SELECT id, uuid, email, full_name FROM global_auth.users WHERE email=? LIMIT 1",
        [normEmail]
      );
      if (!gUser) {
        const randPass = crypto.randomBytes(24).toString("hex");
        const [uIns] = await conn.query(
          "INSERT INTO global_auth.users (uuid, email, password_hash, full_name, email_verified_at) VALUES (?,?,?,?,NOW())",
          [crypto.randomUUID(), normEmail, "sso:" + randPass, name || normEmail.split("@")[0]]
        );
        gUser = { id: uIns.insertId, email: normEmail, full_name: name || normEmail.split("@")[0] };
      }

      if (provider_uid) {
        await conn
          .query(
            "INSERT IGNORE INTO global_auth.oauth_accounts (user_id, provider, provider_user_id, email) VALUES (?,?,?,?)",
            [gUser.id, prov, String(provider_uid), normEmail]
          )
          .catch(() => {});
      }

      let [[tenant]] = await conn.query(
        "SELECT id, name, email FROM tenants WHERE owner_user_id=? OR email=? LIMIT 1",
        [gUser.id, normEmail]
      );
      if (!tenant) {
        const apiToken = "se_tok_" + crypto.randomBytes(20).toString("hex");
        const [tIns] = await conn.query(
          "INSERT INTO tenants (owner_user_id, name, email, api_token) VALUES (?,?,?,?)",
          [gUser.id, (name || normEmail.split("@")[0]) + " Workspace", normEmail, apiToken]
        );
        tenant = {
          id: tIns.insertId,
          name: (name || normEmail.split("@")[0]) + " Workspace",
          email: normEmail
        };
      }

      const sessionToken = crypto.randomBytes(32).toString("hex");
      const tokenHash = crypto.createHash("sha256").update(sessionToken).digest("hex");
      await conn.query(
        "INSERT INTO global_auth.sessions (user_id, token_hash, expires_at) VALUES (?,?,DATE_ADD(NOW(), INTERVAL 7 DAY))",
        [gUser.id, tokenHash]
      );
      await conn.commit();

      res.cookie("se_session", sessionToken, {
        httpOnly: true,
        sameSite: "lax",
        path: "/",
        maxAge: 7 * 86400 * 1000
      });
      res.json({ authenticated: true, provider: prov, user: gUser, tenant });
    } catch (e) {
      await conn.rollback();
      res.status(500).json({ error: "SSO_EXCHANGE_FAILED", message: e.message });
    } finally {
      conn.release();
    }
  });

  // 2. Billing HTTP（sandbox / env-based checkout；live Airwallex intent 由 oauth_live next() 鏈接）
  app.get("/api/v1/billing/plans", auth, async (req, res) => {
    const tid = req.tenant.id;
    const [plans] = await pool.query(
      "SELECT plan_code, name, monthly_quota, included_verify_credits, price_usd, price_hkd, price_twd, features FROM subscription_plans WHERE is_active=1 ORDER BY price_usd ASC"
    );
    const [[tenant]] = await pool.query(
      "SELECT plan_tier, billing_currency, billing_cycle_end, monthly_quota, used_quota, credit_balance FROM tenants WHERE id=?",
      [tid]
    );
    const [orders] = await pool.query(
      "SELECT order_uid, order_type, plan_code, credit_amount, currency, amount, provider, status, paid_at, created_at FROM billing_orders WHERE tenant_id=? ORDER BY id DESC LIMIT 20",
      [tid]
    );
    const [ledger] = await pool.query(
      "SELECT id, delta, balance_after, reason, ref_uid, created_at FROM credit_ledger WHERE tenant_id=? ORDER BY id DESC LIMIT 25",
      [tid]
    );
    res.json({ current: tenant, plans, topup_packages: TOPUP_PACKAGES, orders, ledger });
  });

  app.post("/api/v1/billing/checkout", auth, async (req, res) => {
    const { order_type, plan_code, topup_package, currency } = req.body || {};
    const cur = ["USD", "HKD", "TWD"].includes(String(currency || "USD").toUpperCase())
      ? String(currency || "USD").toUpperCase()
      : "USD";
    const orderUid = "ord_" + crypto.randomBytes(10).toString("hex");
    let amount = 0;
    let creditAmount = 0;
    let resolvedPlan = null;

    if (order_type === "credit_topup") {
      const pkg = TOPUP_PACKAGES[topup_package];
      if (!pkg) return res.status(400).json({ error: "INVALID_TOPUP_PACKAGE" });
      amount = getPriceByCurrency(pkg, cur, "");
      creditAmount = pkg.credits;
    } else {
      const [[plan]] = await pool.query(
        "SELECT * FROM subscription_plans WHERE plan_code=? AND is_active=1 LIMIT 1",
        [plan_code]
      );
      if (!plan) return res.status(400).json({ error: "INVALID_PLAN_CODE" });
      resolvedPlan = plan.plan_code;
      amount = getPriceByCurrency(plan, cur, "price_");
      creditAmount = Number(plan.included_verify_credits);
    }

    const hasAirwallex = Boolean(process.env.AIRWALLEX_CLIENT_ID && process.env.AIRWALLEX_API_KEY);
    const provider = hasAirwallex ? "airwallex" : "sandbox_sim";
    const providerIntentId = "int_" + crypto.randomBytes(12).toString("hex");

    await pool.query(
      "INSERT INTO billing_orders (order_uid, tenant_id, order_type, plan_code, credit_amount, currency, amount, provider, provider_intent_id, status) VALUES (?,?,?,?,?,?,?,?,?,?)",
      [
        orderUid,
        req.tenant.id,
        order_type === "credit_topup" ? "credit_topup" : "subscription",
        resolvedPlan,
        creditAmount,
        cur,
        amount,
        provider,
        providerIntentId,
        "pending"
      ]
    );

    if (amount === 0) {
      const done = await fulfillPaidOrder(pool, orderUid, providerIntentId);
      return res.status(201).json({ order_uid: orderUid, status: "paid", amount: 0, currency: cur, fulfilled: done });
    }

    res.status(201).json({
      order_uid: orderUid,
      provider,
      provider_intent_id: providerIntentId,
      currency: cur,
      amount,
      status: "pending",
      checkout_url: `/dashboard?billing_order=${orderUid}`
    });
  });

  app.post("/api/v1/billing/orders/:orderUid/confirm", auth, async (req, res) => {
    const [[ord]] = await pool.query(
      "SELECT order_uid, provider, status, amount, tenant_id FROM billing_orders WHERE order_uid=? AND tenant_id=? LIMIT 1",
      [req.params.orderUid, req.tenant.id]
    );
    if (!ord) return res.status(404).json({ error: "ORDER_NOT_FOUND" });
    if (ord.status === "paid") {
      return res.json({ ok: true, idempotent: true, order: ord });
    }
    if (ord.provider !== "sandbox_sim") {
      return res.status(403).json({ error: "CONFIRM_REQUIRES_PROVIDER_WEBHOOK" });
    }
    const result = await fulfillPaidOrder(pool, ord.order_uid);
    res.json(result);
  });

  // Verify then fulfill in one registration (no dual Express handlers on this path).
  app.post("/api/v1/billing/webhooks/airwallex", verifyAirwallexWebhook, async (req, res) => {
    const evName = req.body?.name || req.body?.event_type;
    const obj = req.body?.data?.object || req.body || {};
    const orderUid = obj.merchant_order_id || obj.order_uid;
    if (evName === "payment_intent.succeeded" && orderUid) {
      const out = await fulfillPaidOrder(pool, orderUid, obj.id || null);
      return res.json({ received: true, ...out });
    }
    res.json({ received: true, ignored: evName || "unknown" });
  });

  // 3. DEPRECATED SuperAdmin console APIs. SUPERADMIN_EMAILS stays empty.
  // Kept temporarily; Directus saas_ops_commands is the SuperAdmin write path.
  app.get("/api/v1/superadmin/overview", auth, async (req, res) => {
    res.set("Deprecation", "true");
    res.set("Sunset", "Directus saas_* ops");
    if (!(await isSuperAdmin(pool, req.user))) {
      return res.status(403).json({
        error: "SUPERADMIN_REQUIRED",
        message: "僅限平台超級管理員存取全域戰情室。",
        deprecated: true
      });
    }
    const [[kpis]] = await pool.query(`
      SELECT
        (SELECT COUNT(*) FROM tenants) AS total_tenants,
        (SELECT COUNT(*) FROM tenants WHERE sending_frozen_at IS NOT NULL) AS frozen_tenants,
        (SELECT COALESCE(SUM(recipient_count),0) FROM email_dispatches) AS total_emails_dispatched,
        (SELECT COALESCE(SUM(amount),0) FROM billing_orders WHERE status='paid') AS gross_revenue_paid
    `);
    const [tenants] = await pool.query(
      "SELECT id, name, email, plan_tier, billing_currency, monthly_quota, used_quota, credit_balance, reputation_score, sending_frozen_at, freeze_reason, created_at FROM tenants ORDER BY id DESC LIMIT 100"
    );
    const [audits] = await pool.query(
      "SELECT id, actor_email, target_tenant_id, action, details, created_at FROM superadmin_audit_logs ORDER BY id DESC LIMIT 30"
    );
    res.json({ kpis, tenants, audits, deprecated: true });
  });

  app.post("/api/v1/superadmin/tenants/:tenantId/action", auth, async (req, res) => {
    res.set("Deprecation", "true");
    if (!(await isSuperAdmin(pool, req.user))) {
      return res.status(403).json({ error: "SUPERADMIN_REQUIRED", deprecated: true });
    }
    const targetId = Number(req.params.tenantId);
    const { action, reason, add_credits, new_quota } = req.body || {};
    const actor = req.user?.email;
    try {
      if (action === "freeze" || action === "unfreeze") {
        const result = await processOpsCommand(pool, {
          command_uid: `legacy-${crypto.randomUUID()}`.slice(0, 64),
          action,
          tenant_id: targetId,
          reason,
          actor_email: actor
        });
        return res.json({ ...result, deprecated: true });
      }
      if (action === "adjust") {
        const results = [];
        if (Number(add_credits)) {
          results.push(await processOpsCommand(pool, {
            command_uid: `legacy-${crypto.randomUUID()}`.slice(0, 64),
            action: "add_credits",
            tenant_id: targetId,
            add_credits,
            reason,
            actor_email: actor
          }));
        }
        if (Number(new_quota) > 0) {
          results.push(await processOpsCommand(pool, {
            command_uid: `legacy-${crypto.randomUUID()}`.slice(0, 64),
            action: "set_quota",
            tenant_id: targetId,
            new_quota,
            reason,
            actor_email: actor
          }));
        }
        if (!results.length) {
          return res.status(400).json({ error: "INVALID_SUPERADMIN_ACTION", deprecated: true });
        }
        return res.json({ ok: true, target_tenant_id: targetId, action, results, deprecated: true });
      }
      return res.status(400).json({ error: "INVALID_SUPERADMIN_ACTION", deprecated: true });
    } catch (e) {
      return res.status(e.status || 500).json({ ...(e.payload || { error: e.message }), deprecated: true });
    }
  });
}

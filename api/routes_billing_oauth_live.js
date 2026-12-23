import crypto from "node:crypto";
import { SettingsVault } from "./lib/settings_vault.js";
import { getRuntimeSetting } from "./lib/runtime_settings.js";
import { TOPUP_PACKAGES, getPriceByCurrency } from "./domains/billing/packages.js";
import { timingSafeEqualString } from "./domains/billing/superadmin.js";

/**
 * Airwallex webhook signature verifier (.env first, Vault transitional fallback).
 * Missing secret → 503; bad sig → 401 (timingSafeEqual). Call next() on success.
 */
export function createAirwallexWebhookVerifier(vault) {
  return async function airwallexWebhookVerifier(req, res, next) {
    const secret = await getRuntimeSetting("airwallex_webhook_secret", { vault });
    if (!secret) {
      return res.status(503).json({ error: "AIRWALLEX_WEBHOOK_NOT_CONFIGURED" });
    }
    const sig = String(req.headers["x-signature"] || "");
    const ts = String(req.headers["x-timestamp"] || "");
    const expected = crypto
      .createHmac("sha256", secret)
      .update(ts + JSON.stringify(req.body || {}))
      .digest("hex");
    if (!timingSafeEqualString(sig, expected)) {
      return res.status(401).json({ error: "INVALID_AIRWALLEX_SIGNATURE" });
    }
    return next();
  };
}

/**
 * Live OAuth callback + Airwallex checkout intent only.
 * Does NOT register duplicate /auth/sso/providers|authorize, sandbox checkout, or webhook fulfill.
 * Webhook verify is exported for SSO routes to compose (avoids fragile dual path registration).
 */
export function registerBillingOauthLiveRoutes(app, pool, auth, redisConfig) {
  const vault = new SettingsVault(pool, redisConfig);

  app.get("/api/v1/auth/sso/callback", async (req, res) => {
    const { code, state } = req.query || {};
    const provider = state === "github" ? "github" : "google";
    const redirectUri = process.env.SSO_REDIRECT_URI || "https://app.sendemail.ai/api/v1/auth/sso/callback";
    if (!code) return res.status(400).json({ error: "MISSING_OAUTH_CODE" });
    try {
      let profile = null;
      if (provider === "google") {
        const [cid, csec] = await Promise.all([
          getRuntimeSetting("google_client_id", { vault }),
          getRuntimeSetting("google_client_secret", { vault })
        ]);
        const tk = await fetch("https://oauth2.googleapis.com/token", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            code,
            client_id: cid,
            client_secret: csec,
            redirect_uri: redirectUri,
            grant_type: "authorization_code"
          })
        }).then((r) => r.json());
        if (tk.access_token) {
          const u = await fetch("https://www.googleapis.com/oauth2/v2/userinfo", {
            headers: { Authorization: `Bearer ${tk.access_token}` }
          }).then((r) => r.json());
          if (u.email) profile = { provider: "google", provider_uid: u.id, email: u.email, name: u.name };
        }
      } else {
        const [cid, csec] = await Promise.all([
          getRuntimeSetting("github_client_id", { vault }),
          getRuntimeSetting("github_client_secret", { vault })
        ]);
        const tk = await fetch("https://github.com/login/oauth/access_token", {
          method: "POST",
          headers: { Accept: "application/json", "Content-Type": "application/json" },
          body: JSON.stringify({ code, client_id: cid, client_secret: csec, redirect_uri: redirectUri })
        }).then((r) => r.json());
        if (tk.access_token) {
          const u = await fetch("https://api.github.com/user", {
            headers: { Authorization: `Bearer ${tk.access_token}`, "User-Agent": "SendEmail-AI" }
          }).then((r) => r.json());
          const ems = await fetch("https://api.github.com/user/emails", {
            headers: { Authorization: `Bearer ${tk.access_token}`, "User-Agent": "SendEmail-AI" }
          }).then((r) => r.json());
          const primary = Array.isArray(ems) ? (ems.find((e) => e.primary && e.verified) || ems[0])?.email : u.email;
          if (primary) profile = { provider: "github", provider_uid: String(u.id), email: primary, name: u.name || u.login };
        }
      }
      if (!profile) return res.status(401).json({ error: "OAUTH_PROFILE_EXCHANGE_FAILED" });
      const hubSecret = process.env.SSO_HUB_SHARED_SECRET;
      if (!hubSecret) {
        return res.status(503).json({ error: "SSO_HUB_NOT_CONFIGURED" });
      }
      const ex = await fetch("http://127.0.0.1:8096/api/v1/auth/sso/exchange", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-sso-hub-secret": hubSecret
        },
        body: JSON.stringify(profile)
      });
      const setCookie = ex.headers.get("set-cookie");
      if (setCookie) res.setHeader("Set-Cookie", setCookie);
      return res.redirect("/dashboard");
    } catch (e) {
      return res.status(500).json({ error: "OAUTH_CALLBACK_ERROR", message: e.message });
    }
  });

  // When vault has Airwallex credentials, create a live payment intent; otherwise next() → SSO sandbox checkout.
  app.post("/api/v1/billing/checkout", auth, async (req, res, next) => {
    const [cid, apiKey, envMode, apiVer] = await Promise.all([
      getRuntimeSetting("airwallex_client_id", { vault }),
      getRuntimeSetting("airwallex_api_key", { vault }),
      getRuntimeSetting("airwallex_env", { vault }),
      getRuntimeSetting("airwallex_api_version", { vault })
    ]);
    const verHeader = { "x-api-version": apiVer || "2024-06-30" };
    if (!cid || !apiKey) return next();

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

    if (amount === 0) return next();

    const base = envMode === "prod" ? "https://api.airwallex.com" : "https://api-demo.airwallex.com";
    const authRes = await fetch(`${base}/api/v1/authentication/login`, {
      method: "POST",
      headers: { ...verHeader, "x-client-id": cid, "x-api-key": apiKey, "Content-Type": "application/json" }
    })
      .then((r) => r.json())
      .catch(() => ({}));
    if (!authRes.token) return res.status(502).json({ error: "AIRWALLEX_AUTH_FAILED" });

    const intent = await fetch(`${base}/api/v1/pa/payment_intents/create`, {
      method: "POST",
      headers: { ...verHeader, Authorization: `Bearer ${authRes.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        request_id: crypto.randomUUID(),
        amount,
        currency: cur,
        merchant_order_id: orderUid,
        descriptor: `SendEmail.ai ${resolvedPlan || topup_package}`
      })
    })
      .then((r) => r.json())
      .catch(() => ({}));
    if (!intent.id) return res.status(502).json({ error: "AIRWALLEX_INTENT_FAILED", detail: intent });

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
        "airwallex",
        intent.id,
        "pending"
      ]
    );
    res.status(201).json({
      order_uid: orderUid,
      provider: "airwallex",
      env: envMode === "prod" ? "prod" : "demo",
      provider_intent_id: intent.id,
      client_secret: intent.client_secret,
      currency: cur,
      amount,
      status: "pending"
    });
  });
}

export async function fulfillPaidOrder(pool, orderUid, providerIntentId = null) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [[ord]] = await conn.query("SELECT * FROM billing_orders WHERE order_uid=? FOR UPDATE", [orderUid]);
    if (!ord) {
      await conn.rollback();
      return { ok: false, error: "ORDER_NOT_FOUND" };
    }
    if (ord.status === "paid") {
      await conn.commit();
      return { ok: true, idempotent: true, order: ord };
    }

    await conn.query(
      "UPDATE billing_orders SET status='paid', paid_at=NOW(), provider_intent_id=COALESCE(?, provider_intent_id) WHERE id=?",
      [providerIntentId, ord.id]
    );

    const [[tenant]] = await conn.query("SELECT id, credit_balance, monthly_quota FROM tenants WHERE id=? FOR UPDATE", [ord.tenant_id]);
    let addCredits = Number(ord.credit_amount || 0);

    if (ord.order_type === "subscription" && ord.plan_code) {
      const [[plan]] = await conn.query("SELECT * FROM subscription_plans WHERE plan_code=? LIMIT 1", [ord.plan_code]);
      if (plan) {
        addCredits = Number(plan.included_verify_credits || 0);
        await conn.query(
          "UPDATE tenants SET plan_tier=?, billing_currency=?, monthly_quota=?, billing_cycle_end=DATE_ADD(NOW(), INTERVAL 30 DAY) WHERE id=?",
          [plan.plan_code, ord.currency, plan.monthly_quota, tenant.id]
        );
      }
    }

    if (addCredits > 0) {
      const newBal = Number(tenant.credit_balance) + addCredits;
      await conn.query("UPDATE tenants SET credit_balance=? WHERE id=?", [newBal, tenant.id]);
      await conn.query(
        "INSERT INTO credit_ledger (tenant_id, delta, balance_after, reason, ref_uid) VALUES (?,?,?,?,?)",
        [tenant.id, addCredits, newBal, ord.order_type === "subscription" ? `Subscription ${ord.plan_code} credits` : `Top-up ${addCredits} credits`, ord.order_uid]
      );
    }

    await conn.commit();
    return { ok: true, idempotent: false, order_uid: ord.order_uid, credits_added: addCredits };
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
}

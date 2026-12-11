export const TOPUP_PACKAGES = {
  pack_10k: { credits: 10000, usd: 15.0, hkd: 118.0, twd: 480.0 },
  pack_50k: { credits: 50000, usd: 60.0, hkd: 468.0, twd: 1920.0 },
  pack_200k: { credits: 200000, usd: 199.0, hkd: 1550.0, twd: 6350.0 }
};

export function getPriceByCurrency(row, currency, prefix = "price_") {
  const cur = String(currency || "USD").toUpperCase();
  if (cur === "HKD") return Number(row[`${prefix}hkd`] ?? row.hkd);
  if (cur === "TWD") return Number(row[`${prefix}twd`] ?? row.twd);
  return Number(row[`${prefix}usd`] ?? row.usd);
}

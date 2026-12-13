import 'server-only';

export type CurrencyRow = {
  currency_code: string;
  symbol: string;
  exchange_rate_to_usd?: number;
  plan_prices?: Record<string, number>;
  topup_prices?: Record<string, number>;
};

/**
 * Pricing amounts stay on the SaaS API (`supported_currencies`), not Directus.
 * Uses the existing public CMS endpoint only for currency rows (page copy is ignored).
 */
export async function getCurrencies(): Promise<{
  currencies: CurrencyRow[];
  default_currency: string;
}> {
  const base = (process.env.API_INTERNAL_URL || 'http://sendemail-api:8096').replace(/\/$/, '');
  try {
    const res = await fetch(`${base}/api/v1/public/cms?slug=home&locale=en`, {
      // Next.js Data Cache hint (not in lib DOM RequestInit typings)
      ...({ next: { revalidate: 300 } } as RequestInit),
    });
    if (!res.ok) {
      return { currencies: [], default_currency: 'USD' };
    }
    const data = await res.json();
    return {
      currencies: Array.isArray(data.currencies) ? data.currencies : [],
      default_currency: data.default_currency || 'USD',
    };
  } catch (err) {
    console.error('[cms] currency API fetch failed', err instanceof Error ? err.message : 'error');
    return { currencies: [], default_currency: 'USD' };
  }
}

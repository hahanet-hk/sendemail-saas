import 'server-only';
import { directusFetch, type CmsTokenMode } from './client';
import type { DirectusLanguage, DirectusSupportedCurrency } from './directus-schema';

export type CurrencyRow = {
  currency_code: string;
  symbol: string;
  exchange_rate_to_usd?: number;
  plan_prices?: Record<string, number>;
  topup_prices?: Record<string, number>;
};

function parsePriceMap(value: unknown): Record<string, number> | undefined {
  if (!value) return undefined;
  if (typeof value === 'object') return value as Record<string, number>;
  if (typeof value === 'string') {
    try {
      return JSON.parse(value) as Record<string, number>;
    } catch {
      return undefined;
    }
  }
  return undefined;
}

function isActive(value: unknown): boolean {
  return value === true || value === 1 || value === '1' || value == null;
}

/**
 * Display prices live in Directus `supported_currencies`.
 * Checkout still charges from subscription_plans / TOPUP_PACKAGES.
 */
export async function getCurrencies(
  locale = 'en',
  mode: CmsTokenMode = 'published',
): Promise<{
  currencies: CurrencyRow[];
  default_currency: string;
}> {
  try {
    const [currencyData, languageData] = await Promise.all([
      directusFetch<{ data: DirectusSupportedCurrency[] }>({
        mode,
        path: '/items/supported_currencies',
        tags: mode === 'published' ? ['cms:currencies'] : [],
        searchParams: {
          fields: 'currency_code,symbol,exchange_rate_to_usd,plan_prices,topup_prices,is_active',
          limit: '-1',
        },
      }),
      directusFetch<{ data: DirectusLanguage[] }>({
        mode,
        path: '/items/languages',
        tags: mode === 'published' ? ['cms:languages'] : [],
        searchParams: {
          fields: 'code,default_currency,is_active,sort_order',
          limit: '-1',
        },
      }),
    ]);

    const currencies = (currencyData?.data || [])
      .filter((row) => isActive(row.is_active))
      .map((row) => ({
        currency_code: row.currency_code,
        symbol: row.symbol,
        exchange_rate_to_usd:
          row.exchange_rate_to_usd == null ? undefined : Number(row.exchange_rate_to_usd),
        plan_prices: parsePriceMap(row.plan_prices),
        topup_prices: parsePriceMap(row.topup_prices),
      }));

    const languages = (languageData?.data || []).filter((row) => isActive(row.is_active));
    const active = languages.find((row) => row.code === locale) || languages[0];

    return {
      currencies,
      default_currency: active?.default_currency || 'USD',
    };
  } catch (err) {
    console.error('[cms] Directus currency fetch failed', err instanceof Error ? err.message : 'error');
    return { currencies: [], default_currency: 'USD' };
  }
}

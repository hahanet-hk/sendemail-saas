/**
 * Server-side Directus REST helper.
 * Never expose tokens to browser clients or NEXT_PUBLIC_*.
 */

function trimEnv(name) {
  return String(process.env[name] || '').trim();
}

export function getDirectusUrl() {
  return trimEnv('DIRECTUS_URL').replace(/\/$/, '');
}

/** Public marketing reads: prefer API server token, else Public Reader. */
export function getDirectusReadToken() {
  return trimEnv('DIRECTUS_API_TOKEN') || trimEnv('DIRECTUS_READ_TOKEN');
}

/** ops_settings requires the server-only API token. Public Reader must not be used. */
export function getDirectusApiToken() {
  return trimEnv('DIRECTUS_API_TOKEN');
}

export async function directusGet(path, { token, searchParams } = {}) {
  const base = getDirectusUrl();
  const auth = token || getDirectusReadToken();
  if (!base || !auth) {
    const err = new Error('DIRECTUS_NOT_CONFIGURED');
    err.code = 'DIRECTUS_NOT_CONFIGURED';
    throw err;
  }

  const url = new URL(`${base}${path.startsWith('/') ? path : `/${path}`}`);
  if (searchParams) {
    for (const [k, v] of Object.entries(searchParams)) {
      if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
    }
  }

  const res = await fetch(url.toString(), {
    headers: {
      Authorization: `Bearer ${auth}`,
      'Content-Type': 'application/json',
    },
  });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text };
  }
  if (!res.ok) {
    const msg = data?.errors?.[0]?.message || data?.message || res.statusText;
    const err = new Error(`Directus ${path} → ${res.status}: ${msg}`);
    err.status = res.status;
    throw err;
  }
  return data;
}

function parseJsonField(value) {
  if (value == null) return {};
  if (typeof value === 'object') return value;
  try {
    return JSON.parse(String(value));
  } catch {
    return {};
  }
}

function isActiveFlag(value) {
  return value === true || value === 1 || value === '1' || value === 'true';
}

export async function fetchDirectusLanguages({ activeOnly = true } = {}) {
  const data = await directusGet('/items/languages', {
    searchParams: {
      fields: 'code,name,direction,default_currency,is_active,sort_order',
      limit: '-1',
      sort: 'sort_order',
    },
  });
  const rows = Array.isArray(data?.data) ? data.data : [];
  return rows
    .filter((row) => (activeOnly ? isActiveFlag(row.is_active) || row.is_active == null : true))
    .map((row) => ({
      locale_code: row.code,
      label: row.name,
      default_currency: row.default_currency || 'USD',
      sort_order: Number(row.sort_order) || 100,
      is_active: isActiveFlag(row.is_active) || row.is_active == null ? 1 : 0,
    }))
    .sort((a, b) => a.sort_order - b.sort_order);
}

export async function fetchDirectusCurrencies({ activeOnly = true } = {}) {
  const data = await directusGet('/items/supported_currencies', {
    searchParams: {
      fields: 'currency_code,symbol,exchange_rate_to_usd,plan_prices,topup_prices,is_active',
      limit: '-1',
    },
  });
  const rows = Array.isArray(data?.data) ? data.data : [];
  return rows
    .filter((row) => (activeOnly ? isActiveFlag(row.is_active) || row.is_active == null : true))
    .map((row) => ({
      currency_code: row.currency_code,
      symbol: row.symbol,
      exchange_rate_to_usd: row.exchange_rate_to_usd,
      plan_prices: parseJsonField(row.plan_prices),
      topup_prices: parseJsonField(row.topup_prices),
      is_active: isActiveFlag(row.is_active) || row.is_active == null ? 1 : 0,
    }));
}

export async function fetchDirectusPage(slug, locale) {
  const filter = { slug: { _eq: slug }, status: { _eq: 'published' } };
  const data = await directusGet('/items/pages', {
    searchParams: {
      filter: JSON.stringify(filter),
      fields: 'slug,status,date_updated,translations.languages_code,translations.seo_title,translations.seo_description,translations.schema_jsonld',
      limit: '1',
    },
  });
  const page = data?.data?.[0];
  if (!page) return null;
  const translations = Array.isArray(page.translations) ? page.translations : [];
  const match =
    translations.find((t) => {
      const code = typeof t.languages_code === 'string' ? t.languages_code : t.languages_code?.code;
      return code === locale;
    }) ||
    translations.find((t) => {
      const code = typeof t.languages_code === 'string' ? t.languages_code : t.languages_code?.code;
      return code === 'en';
    }) ||
    null;
  if (!match) return null;
  return {
    page_slug: page.slug,
    locale_code: locale,
    seo_title: match.seo_title || null,
    seo_description: match.seo_description || null,
    og_image_url: null,
    schema_jsonld: match.schema_jsonld || {},
    content_blocks: null,
    updated_at: page.date_updated || null,
  };
}

export async function fetchOpsSettings() {
  const token = getDirectusApiToken();
  if (!getDirectusUrl() || !token) return null;
  const data = await directusGet('/items/ops_settings', {
    token,
    searchParams: {
      fields:
        'turnstile_site_key,cloudflare_zone_id,airwallex_client_id,airwallex_env,airwallex_api_version,default_locale,ops_telegram_chat_id',
    },
  });
  return data?.data || null;
}

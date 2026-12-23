#!/usr/bin/env node
/**
 * Apply marketing CMS collections + seed into a running Directus.
 * Requires: DIRECTUS_URL, and DIRECTUS_ADMIN_EMAIL/DIRECTUS_ADMIN_PASSWORD
 * (or ADMIN_EMAIL/ADMIN_PASSWORD from the independent Directus .env)
 * Optional: SEED_PATH (default ./seed.json next to this file)
 *
 * Does not print tokens or passwords. Creates content model only;
 * Editor role + static tokens are documented in README (manual admin steps).
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const BASE = (process.env.DIRECTUS_URL || 'http://127.0.0.1:8055').replace(/\/$/, '');
const EMAIL = process.env.DIRECTUS_ADMIN_EMAIL || process.env.ADMIN_EMAIL;
const PASSWORD = process.env.DIRECTUS_ADMIN_PASSWORD || process.env.ADMIN_PASSWORD;
const SEED_PATH = process.env.SEED_PATH || join(__dirname, 'seed.json');

if (!EMAIL || !PASSWORD) {
  console.error('Set DIRECTUS_ADMIN_EMAIL/DIRECTUS_ADMIN_PASSWORD or ADMIN_EMAIL/ADMIN_PASSWORD');
  process.exit(1);
}

async function req(method, path, { token, body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text };
  }
  if (!res.ok) {
    const msg = data?.errors?.[0]?.message || data?.message || text || res.statusText;
    const err = new Error(`${method} ${path} → ${res.status}: ${msg}`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

async function login() {
  const data = await req('POST', '/auth/login', {
    body: { email: EMAIL, password: PASSWORD },
  });
  return data.data.access_token;
}

async function ensureCollection(token, collection, meta = {}, fields = null) {
  try {
    await req('GET', `/collections/${collection}`, { token });
    return false;
  } catch (e) {
    if (e.status !== 403 && e.status !== 404) throw e;
  }
  const body = {
    collection,
    meta: {
      accountability: 'all',
      ...meta,
    },
    schema: {},
  };
  // Include primary-key fields at create time so Directus does not auto-add integer `id`.
  if (Array.isArray(fields) && fields.length) {
    body.fields = fields;
  }
  await req('POST', '/collections', { token, body });
  return true;
}

const UUID_PK = {
  field: 'id',
  type: 'uuid',
  meta: { hidden: true, readonly: true, interface: 'input', special: ['uuid'] },
  schema: { is_primary_key: true, length: 36, has_auto_increment: false },
};

const INT_PK = {
  field: 'id',
  type: 'integer',
  meta: { hidden: true },
  schema: { is_primary_key: true, has_auto_increment: true },
};

async function ensureField(token, collection, field, partial) {
  try {
    await req('GET', `/fields/${collection}/${field}`, { token });
    return false;
  } catch (e) {
    if (e.status !== 403 && e.status !== 404) throw e;
  }
  try {
    await req('POST', `/fields/${collection}`, {
      token,
      body: { field, ...partial },
    });
    return true;
  } catch (e) {
    // Idempotent re-runs / race after create-with-fields
    if (e.status === 400 || e.status === 409) return false;
    if (String(e.message || '').includes('Multiple primary key')) return false;
    throw e;
  }
}

async function ensureRelation(token, relation) {
  try {
    await req('POST', '/relations', { token, body: relation });
    return true;
  } catch (e) {
    // Already exists / conflict
    if (e.status === 400 || e.status === 409) return false;
    throw e;
  }
}

const BLOCK_DEFS = [
  {
    collection: 'block_hero',
    fields: [
      ['eyebrow', { type: 'string', meta: { interface: 'input' } }],
      ['title', { type: 'text', meta: { interface: 'input-multiline' } }],
      ['subtitle', { type: 'text', meta: { interface: 'input-multiline' } }],
      ['primary_label', { type: 'string', meta: { interface: 'input' } }],
      ['primary_href', { type: 'string', meta: { interface: 'input' } }],
      ['secondary_label', { type: 'string', meta: { interface: 'input' } }],
      ['secondary_href', { type: 'string', meta: { interface: 'input' } }],
    ],
  },
  {
    collection: 'block_columns',
    fields: [
      ['heading', { type: 'string', meta: { interface: 'input' } }],
      ['items', { type: 'json', meta: { interface: 'input-code', options: { language: 'json' } } }],
    ],
  },
  {
    collection: 'block_richtext',
    fields: [
      ['body', { type: 'text', meta: { interface: 'input-rich-text-md' } }],
    ],
  },
  {
    collection: 'block_faq',
    fields: [
      ['heading', { type: 'string', meta: { interface: 'input' } }],
      ['items', { type: 'json', meta: { interface: 'input-code', options: { language: 'json' } } }],
    ],
  },
  {
    collection: 'block_cta',
    fields: [
      ['title', { type: 'string', meta: { interface: 'input' } }],
      ['body', { type: 'text', meta: { interface: 'input-multiline' } }],
      ['label', { type: 'string', meta: { interface: 'input' } }],
      ['href', { type: 'string', meta: { interface: 'input' } }],
    ],
  },
  {
    collection: 'block_pricing',
    fields: [
      ['heading', { type: 'string', meta: { interface: 'input' } }],
      ['footnote', { type: 'text', meta: { interface: 'input-multiline' } }],
    ],
  },
];

async function createBlockFamily(token, def) {
  const { collection, fields } = def;
  const translations = `${collection}_translations`;

  await ensureCollection(
    token,
    collection,
    { icon: 'view_module', display_template: '{{id}}', hidden: false },
    [UUID_PK],
  );

  await ensureCollection(
    token,
    translations,
    { icon: 'translate', hidden: true },
    [UUID_PK],
  );
  await ensureField(token, translations, `${collection}_id`, {
    type: 'uuid',
    meta: { interface: 'select-dropdown-m2o', special: ['m2o'] },
    schema: {},
  });
  await ensureField(token, translations, 'languages_code', {
    type: 'string',
    meta: { interface: 'select-dropdown-m2o', special: ['m2o'] },
    schema: { length: 16 },
  });
  for (const [name, partial] of fields) {
    await ensureField(token, translations, name, { ...partial, schema: partial.schema || {} });
  }

  await ensureField(token, collection, 'translations', {
    type: 'alias',
    meta: {
      interface: 'translations',
      special: ['translations'],
      options: { languageField: 'code', defaultLanguage: 'en' },
    },
  });

  await ensureRelation(token, {
    collection: translations,
    field: `${collection}_id`,
    related_collection: collection,
    meta: { one_field: 'translations', junction_field: 'languages_code' },
    schema: { on_delete: 'CASCADE' },
  });
  await ensureRelation(token, {
    collection: translations,
    field: 'languages_code',
    related_collection: 'languages',
    meta: { one_field: null, junction_field: `${collection}_id` },
    schema: { on_delete: 'SET NULL' },
  });
}

async function buildSchema(token) {
  // languages — string PK must be declared at collection create time
  await ensureCollection(
    token,
    'languages',
    { icon: 'translate', singleton: false },
    [
      {
        field: 'code',
        type: 'string',
        meta: { interface: 'input', required: true },
        schema: { is_primary_key: true, length: 16 },
      },
    ],
  );
  await ensureField(token, 'languages', 'name', {
    type: 'string',
    meta: { interface: 'input', required: true },
    schema: { length: 64 },
  });
  await ensureField(token, 'languages', 'direction', {
    type: 'string',
    meta: { interface: 'select-dropdown', options: { choices: [{ text: 'LTR', value: 'ltr' }, { text: 'RTL', value: 'rtl' }] } },
    schema: { length: 3, default_value: 'ltr' },
  });
  await ensureField(token, 'languages', 'default_currency', {
    type: 'string',
    meta: { interface: 'input', note: 'Display currency for this locale (USD/HKD/TWD).' },
    schema: { length: 8, default_value: 'USD' },
  });
  await ensureField(token, 'languages', 'is_active', {
    type: 'boolean',
    meta: { interface: 'boolean', special: ['cast-boolean'] },
    schema: { default_value: true },
  });
  await ensureField(token, 'languages', 'sort_order', {
    type: 'integer',
    meta: { interface: 'input' },
    schema: { default_value: 100 },
  });

  // supported_currencies — display prices (checkout still uses subscription_plans / TOPUP_PACKAGES)
  await ensureCollection(
    token,
    'supported_currencies',
    { icon: 'payments', display_template: '{{currency_code}} {{symbol}}', singleton: false },
    [
      {
        field: 'currency_code',
        type: 'string',
        meta: { interface: 'input', required: true },
        schema: { is_primary_key: true, length: 8 },
      },
    ],
  );
  await ensureField(token, 'supported_currencies', 'symbol', {
    type: 'string',
    meta: { interface: 'input', required: true },
    schema: { length: 16 },
  });
  await ensureField(token, 'supported_currencies', 'exchange_rate_to_usd', {
    type: 'decimal',
    meta: { interface: 'input' },
    schema: { numeric_precision: 12, numeric_scale: 6, default_value: 1 },
  });
  await ensureField(token, 'supported_currencies', 'plan_prices', {
    type: 'json',
    meta: { interface: 'input-code', options: { language: 'json' } },
    schema: {},
  });
  await ensureField(token, 'supported_currencies', 'topup_prices', {
    type: 'json',
    meta: { interface: 'input-code', options: { language: 'json' } },
    schema: {},
  });
  await ensureField(token, 'supported_currencies', 'is_active', {
    type: 'boolean',
    meta: { interface: 'boolean', special: ['cast-boolean'] },
    schema: { default_value: true },
  });

  // pages
  await ensureCollection(
    token,
    'pages',
    {
      icon: 'article',
      display_template: '{{slug}}',
      archive_field: 'status',
      archive_value: 'archived',
      unarchive_value: 'draft',
    },
    [UUID_PK],
  );
  await ensureField(token, 'pages', 'status', {
    type: 'string',
    meta: {
      interface: 'select-dropdown',
      options: {
        choices: [
          { text: 'Draft', value: 'draft' },
          { text: 'Published', value: 'published' },
        ],
      },
      width: 'half',
    },
    schema: { default_value: 'draft', length: 16 },
  });
  await ensureField(token, 'pages', 'slug', {
    type: 'string',
    meta: { interface: 'input', required: true, note: 'Unique; home maps to /. Whitelist: home, pricing, features, security, docs (+ editor-added).' },
    schema: { is_unique: true, length: 128 },
  });
  await ensureField(token, 'pages', 'date_created', {
    type: 'timestamp',
    meta: { special: ['date-created'], interface: 'datetime', readonly: true, hidden: true },
    schema: {},
  });
  await ensureField(token, 'pages', 'date_updated', {
    type: 'timestamp',
    meta: { special: ['date-updated'], interface: 'datetime', readonly: true, hidden: true },
    schema: {},
  });

  // pages_translations (SEO only; blocks hang off pages via M2A)
  await ensureCollection(token, 'pages_translations', { icon: 'translate', hidden: true }, [UUID_PK]);
  await ensureField(token, 'pages_translations', 'pages_id', {
    type: 'uuid',
    meta: { interface: 'select-dropdown-m2o', special: ['m2o'] },
    schema: {},
  });
  await ensureField(token, 'pages_translations', 'languages_code', {
    type: 'string',
    meta: { interface: 'select-dropdown-m2o', special: ['m2o'] },
    schema: { length: 16 },
  });
  await ensureField(token, 'pages_translations', 'seo_title', {
    type: 'string',
    meta: { interface: 'input' },
    schema: { length: 255 },
  });
  await ensureField(token, 'pages_translations', 'seo_description', {
    type: 'text',
    meta: { interface: 'input-multiline' },
    schema: {},
  });
  await ensureField(token, 'pages_translations', 'og_image', {
    type: 'uuid',
    meta: { interface: 'file-image', special: ['file'] },
    schema: {},
  });
  await ensureField(token, 'pages_translations', 'schema_jsonld', {
    type: 'json',
    meta: { interface: 'input-code', options: { language: 'json' } },
    schema: {},
  });
  await ensureField(token, 'pages', 'translations', {
    type: 'alias',
    meta: {
      interface: 'translations',
      special: ['translations'],
      options: { languageField: 'code', defaultLanguage: 'en' },
    },
  });
  await ensureRelation(token, {
    collection: 'pages_translations',
    field: 'pages_id',
    related_collection: 'pages',
    meta: { one_field: 'translations', junction_field: 'languages_code' },
    schema: { on_delete: 'CASCADE' },
  });
  await ensureRelation(token, {
    collection: 'pages_translations',
    field: 'languages_code',
    related_collection: 'languages',
    meta: { junction_field: 'pages_id' },
    schema: { on_delete: 'SET NULL' },
  });
  await ensureRelation(token, {
    collection: 'pages_translations',
    field: 'og_image',
    related_collection: 'directus_files',
    meta: {},
    schema: { on_delete: 'SET NULL' },
  });

  for (const def of BLOCK_DEFS) {
    await createBlockFamily(token, def);
  }

  // pages_blocks M2A junction
  await ensureCollection(token, 'pages_blocks', { icon: 'import_export', hidden: true }, [INT_PK]);
  await ensureField(token, 'pages_blocks', 'pages_id', {
    type: 'uuid',
    meta: { hidden: true },
    schema: {},
  });
  await ensureField(token, 'pages_blocks', 'item', {
    type: 'string',
    meta: { hidden: true },
    schema: {},
  });
  await ensureField(token, 'pages_blocks', 'collection', {
    type: 'string',
    meta: { hidden: true },
    schema: {},
  });
  await ensureField(token, 'pages_blocks', 'sort', {
    type: 'integer',
    meta: { interface: 'input', hidden: true },
    schema: {},
  });
  await ensureField(token, 'pages', 'blocks', {
    type: 'alias',
    meta: {
      interface: 'list-m2a',
      special: ['m2a'],
      options: {
        allowedCollections: BLOCK_DEFS.map((b) => b.collection),
      },
    },
  });
  await ensureRelation(token, {
    collection: 'pages_blocks',
    field: 'pages_id',
    related_collection: 'pages',
    meta: {
      one_field: 'blocks',
      junction_field: 'item',
      one_allowed_collections: BLOCK_DEFS.map((b) => b.collection),
      one_collection_field: 'collection',
      sort_field: 'sort',
    },
    schema: { on_delete: 'CASCADE' },
  });
  // Polymorphic M2A side (item + collection)
  await ensureRelation(token, {
    collection: 'pages_blocks',
    field: 'item',
    related_collection: null,
    meta: {
      one_allowed_collections: BLOCK_DEFS.map((b) => b.collection),
      one_collection_field: 'collection',
      junction_field: 'pages_id',
    },
    schema: null,
  });

  // navigation singleton
  await ensureCollection(token, 'navigation', { icon: 'menu', singleton: true }, [INT_PK]);
  await ensureCollection(token, 'navigation_translations', { icon: 'translate', hidden: true }, [UUID_PK]);
  await ensureField(token, 'navigation_translations', 'navigation_id', {
    type: 'integer',
    meta: { special: ['m2o'] },
    schema: {},
  });
  await ensureField(token, 'navigation_translations', 'languages_code', {
    type: 'string',
    meta: { special: ['m2o'] },
    schema: { length: 16 },
  });
  await ensureField(token, 'navigation_translations', 'header_links', {
    type: 'json',
    meta: { interface: 'input-code', options: { language: 'json' } },
    schema: {},
  });
  await ensureField(token, 'navigation_translations', 'footer_links', {
    type: 'json',
    meta: { interface: 'input-code', options: { language: 'json' } },
    schema: {},
  });
  await ensureField(token, 'navigation_translations', 'footer_note', {
    type: 'text',
    meta: { interface: 'input-multiline' },
    schema: {},
  });
  await ensureField(token, 'navigation', 'translations', {
    type: 'alias',
    meta: { interface: 'translations', special: ['translations'] },
  });
  await ensureRelation(token, {
    collection: 'navigation_translations',
    field: 'navigation_id',
    related_collection: 'navigation',
    meta: { one_field: 'translations', junction_field: 'languages_code' },
    schema: { on_delete: 'CASCADE' },
  });
  await ensureRelation(token, {
    collection: 'navigation_translations',
    field: 'languages_code',
    related_collection: 'languages',
    meta: { junction_field: 'navigation_id' },
    schema: { on_delete: 'SET NULL' },
  });

  // site_settings singleton
  await ensureCollection(token, 'site_settings', { icon: 'settings', singleton: true }, [INT_PK]);
  await ensureField(token, 'site_settings', 'default_locale', {
    type: 'string',
    meta: { interface: 'input', note: 'Fallback locale code (en).' },
    schema: { default_value: 'en', length: 16 },
  });
  await ensureField(token, 'site_settings', 'locales', {
    type: 'json',
    meta: { interface: 'input-code', options: { language: 'json' }, note: 'Enabled locale codes array.' },
    schema: {},
  });
  await ensureField(token, 'site_settings', 'gtm_container_id', {
    type: 'string',
    meta: { interface: 'input', note: 'Reserved; scripts not loaded this phase.' },
    schema: { length: 64 },
  });
  await ensureField(token, 'site_settings', 'meta_pixel_id', {
    type: 'string',
    meta: { interface: 'input', note: 'Reserved; scripts not loaded this phase.' },
    schema: { length: 64 },
  });

  // ops_settings singleton — non-secret runtime fields only. Never store secrets here.
  await ensureCollection(token, 'ops_settings', { icon: 'tune', singleton: true, hidden: false }, [INT_PK]);
  await ensureField(token, 'ops_settings', 'turnstile_site_key', {
    type: 'string',
    meta: { interface: 'input', note: 'Public Turnstile site key. Secret stays in .env.' },
    schema: { length: 128 },
  });
  await ensureField(token, 'ops_settings', 'cloudflare_zone_id', {
    type: 'string',
    meta: { interface: 'input' },
    schema: { length: 64 },
  });
  await ensureField(token, 'ops_settings', 'airwallex_client_id', {
    type: 'string',
    meta: { interface: 'input', note: 'Non-secret client id. API key stays in .env.' },
    schema: { length: 128 },
  });
  await ensureField(token, 'ops_settings', 'airwallex_env', {
    type: 'string',
    meta: {
      interface: 'select-dropdown',
      options: { choices: [{ text: 'Demo / sandbox', value: 'sandbox' }, { text: 'Production', value: 'prod' }] },
    },
    schema: { length: 16, default_value: 'sandbox' },
  });
  await ensureField(token, 'ops_settings', 'airwallex_api_version', {
    type: 'string',
    meta: { interface: 'input' },
    schema: { length: 32 },
  });
  await ensureField(token, 'ops_settings', 'default_locale', {
    type: 'string',
    meta: { interface: 'input' },
    schema: { length: 16, default_value: 'en' },
  });
  await ensureField(token, 'ops_settings', 'ops_telegram_chat_id', {
    type: 'string',
    meta: { interface: 'input', note: 'Chat id only. Bot token stays in .env.' },
    schema: { length: 64 },
  });
}

async function upsertItem(token, collection, filterQuery, payload, { pk = 'id' } = {}) {
  const q = new URLSearchParams({
    filter: JSON.stringify(filterQuery),
    limit: '1',
    fields: pk,
  });
  const existing = await req('GET', `/items/${collection}?${q}`, { token });
  const key = existing?.data?.[0]?.[pk];
  if (key != null) {
    await req('PATCH', `/items/${collection}/${encodeURIComponent(key)}`, { token, body: payload });
    return key;
  }
  const created = await req('POST', `/items/${collection}`, { token, body: payload });
  return created.data?.[pk] ?? created.data?.id;
}

async function seed(token) {
  const seed = JSON.parse(readFileSync(SEED_PATH, 'utf8'));

  for (const lang of seed.languages) {
    await upsertItem(token, 'languages', { code: { _eq: lang.code } }, lang, { pk: 'code' });
  }

  for (const currency of seed.supported_currencies || []) {
    await upsertItem(
      token,
      'supported_currencies',
      { currency_code: { _eq: currency.currency_code } },
      currency,
      { pk: 'currency_code' },
    );
  }

  // Singletons: ensure row exists (GET materializes), then PATCH object body.
  await req('GET', '/items/site_settings', { token });
  await req('PATCH', '/items/site_settings', { token, body: seed.site_settings });

  if (seed.ops_settings) {
    const current = await req('GET', '/items/ops_settings', { token });
    const row = current?.data || {};
    const keys = Object.keys(seed.ops_settings);
    const empty = keys.every((k) => row[k] == null || String(row[k]).trim() === '');
    if (empty) {
      await req('PATCH', '/items/ops_settings', { token, body: seed.ops_settings });
    }
  }

  await req('GET', '/items/navigation', { token });
  await req('PATCH', '/items/navigation', {
    token,
    body: { translations: seed.navigation.translations },
  });

  for (const page of seed.pages) {
    const blocks = [];
    if (page.hero) {
      const heroBody = {
        translations: Object.entries(page.hero).map(([code, fields]) => ({
          languages_code: code,
          ...fields,
        })),
      };
      const hero = await req('POST', '/items/block_hero', { token, body: heroBody });
      // M2A `item` must be the related UUID string (not `{ id }`).
      blocks.push({ collection: 'block_hero', item: hero.data.id });
    }
    if (page.pricing) {
      const pricingBody = {
        translations: Object.entries(page.pricing).map(([code, fields]) => ({
          languages_code: code,
          ...fields,
        })),
      };
      const pricing = await req('POST', '/items/block_pricing', { token, body: pricingBody });
      blocks.push({ collection: 'block_pricing', item: pricing.data.id });
    }

    const seoTranslations = Object.entries(page.seo || {}).map(([code, fields]) => ({
      languages_code: code,
      ...fields,
    }));

    const filter = { slug: { _eq: page.slug } };
    const existing = await req(
      'GET',
      `/items/pages?filter=${encodeURIComponent(JSON.stringify(filter))}&limit=1&fields=id`,
      { token },
    );
    const payload = {
      slug: page.slug,
      status: page.status || 'published',
      translations: seoTranslations,
      blocks,
    };
    if (existing?.data?.[0]?.id) {
      // Replace blocks on re-seed by patching; keep slug/status/seo
      await req('PATCH', `/items/pages/${existing.data[0].id}`, {
        token,
        body: {
          status: payload.status,
          translations: seoTranslations,
          // avoid duplicating blocks endlessly on re-run — only set blocks if page had none
        },
      });
      const withBlocks = await req(
        'GET',
        `/items/pages/${existing.data[0].id}?fields=id,blocks`,
        { token },
      );
      if (!withBlocks?.data?.blocks?.length && blocks.length) {
        await req('PATCH', `/items/pages/${existing.data[0].id}`, {
          token,
          body: { blocks },
        });
      }
    } else {
      await req('POST', '/items/pages', { token, body: payload });
    }
  }
}

async function ensureEditorRole(token) {
  const roles = await req('GET', '/roles?limit=-1', { token });
  let editor = (roles.data || []).find((r) => r.name === 'Editor');
  if (!editor) {
    const created = await req('POST', '/roles', {
      token,
      body: {
        name: 'Editor',
        icon: 'edit',
        description: 'Can edit and publish marketing content; cannot change schema or tokens.',
        admin_access: false,
        app_access: true,
      },
    });
    editor = created.data;
    console.log('Created Editor role (id stored server-side). Configure collection permissions in admin UI if needed.');
  } else {
    console.log('Editor role already exists.');
  }
  return editor?.id;
}

async function main() {
  console.log(`Bootstrapping Directus at ${BASE}`);
  const token = await login();
  await buildSchema(token);
  console.log('Schema collections ensured.');
  await seed(token);
  console.log('Seed applied (five published pages with English heroes where defined).');
  await ensureEditorRole(token);
  console.log('Done. Next: create READ + PREVIEW static tokens and publish Flow (see directus/README.md).');
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});

#!/usr/bin/env node
/**
 * Idempotent: add www chrome fields on site_settings, create navigation_items,
 * seed only when empty, and grant web reader policies read-only on those collections.
 *
 * Does not overwrite existing rows or non-empty chrome fields.
 * Does not change saas_* / saas_ops_commands / Editor / Administrator permissions.
 * Does not print tokens, passwords, or secrets.
 *
 * Requires DIRECTUS_URL and DIRECTUS_ADMIN_EMAIL/DIRECTUS_ADMIN_PASSWORD
 * (or ADMIN_EMAIL/ADMIN_PASSWORD). Optional: SENDEMAIL_ENV_PATH to read
 * CMS_REVALIDATE_SECRET for the chrome revalidate Flow (never prints it).
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
const BASE = (process.env.DIRECTUS_URL || 'http://127.0.0.1:8055').replace(/\/$/, '');
const EMAIL = process.env.DIRECTUS_ADMIN_EMAIL || process.env.ADMIN_EMAIL;
const PASSWORD = process.env.DIRECTUS_ADMIN_PASSWORD || process.env.ADMIN_PASSWORD;
const ENV_PATH = process.env.SENDEMAIL_ENV_PATH || join(ROOT, '.env');

if (!EMAIL || !PASSWORD) {
  console.error('Set DIRECTUS_ADMIN_EMAIL/DIRECTUS_ADMIN_PASSWORD or ADMIN_EMAIL/ADMIN_PASSWORD');
  process.exit(1);
}

const INT_PK = {
  field: 'id',
  type: 'integer',
  meta: { hidden: true },
  schema: { is_primary_key: true, has_auto_increment: true },
};

const SITE_CHROME_FIELDS = [
  [
    'site_name',
    {
      type: 'string',
      meta: { interface: 'input', note: 'Public site name. Empty falls back to SendEmail.ai.' },
      schema: { length: 128 },
    },
  ],
  [
    'logo_desktop',
    {
      type: 'uuid',
      meta: { interface: 'file-image', special: ['file'], note: 'Desktop header logo.' },
      schema: {},
    },
  ],
  [
    'logo_mobile',
    {
      type: 'uuid',
      meta: { interface: 'file-image', special: ['file'], note: 'Mobile header logo. Empty uses desktop logo.' },
      schema: {},
    },
  ],
  [
    'header_cta_label',
    {
      type: 'string',
      meta: { interface: 'input', note: 'Header button label. Empty falls back to Console.' },
      schema: { length: 64 },
    },
  ],
  [
    'header_cta_url',
    {
      type: 'string',
      meta: { interface: 'input', note: 'Header button URL. Empty falls back to https://app.sendemail.ai.' },
      schema: { length: 512 },
    },
  ],
  [
    'footer_text',
    {
      type: 'text',
      meta: { interface: 'input-multiline', note: 'Desktop footer text.' },
      schema: {},
    },
  ],
  [
    'footer_text_mobile',
    {
      type: 'text',
      meta: { interface: 'input-multiline', note: 'Mobile footer text. Empty uses footer_text.' },
      schema: {},
    },
  ],
  [
    'copyright_text',
    {
      type: 'string',
      meta: { interface: 'input', note: 'Optional copyright line.' },
      schema: { length: 255 },
    },
  ],
  [
    'announcement_text',
    {
      type: 'text',
      meta: { interface: 'input-multiline', note: 'Optional announcement above the header. Empty hides the bar.' },
      schema: {},
    },
  ],
];

const NAV_ITEM_FIELDS = [
  [
    'location',
    {
      type: 'string',
      meta: {
        interface: 'select-dropdown',
        required: true,
        options: {
          choices: [
            { text: 'Header', value: 'header' },
            { text: 'Footer', value: 'footer' },
          ],
        },
      },
      schema: { length: 16, default_value: 'header', is_nullable: false },
    },
  ],
  [
    'group',
    {
      type: 'string',
      meta: { interface: 'input', note: 'Footer column title. Leave empty for ungrouped links.' },
      schema: { length: 64 },
    },
  ],
  [
    'label',
    {
      type: 'string',
      meta: { interface: 'input', required: true },
      schema: { length: 128, is_nullable: false },
    },
  ],
  [
    'href',
    {
      type: 'string',
      meta: { interface: 'input', required: true },
      schema: { length: 512, is_nullable: false },
    },
  ],
  [
    'visibility',
    {
      type: 'string',
      meta: {
        interface: 'select-dropdown',
        options: {
          choices: [
            { text: 'Desktop and mobile', value: 'both' },
            { text: 'Desktop only', value: 'desktop_only' },
            { text: 'Mobile only', value: 'mobile_only' },
          ],
        },
      },
      schema: { length: 16, default_value: 'both' },
    },
  ],
  [
    'sort',
    {
      type: 'integer',
      meta: { interface: 'input', note: 'Lower numbers appear first.' },
      schema: { default_value: 0 },
    },
  ],
  [
    'open_in_new_tab',
    {
      type: 'boolean',
      meta: { interface: 'boolean', special: ['cast-boolean'] },
      schema: { default_value: false },
    },
  ],
  [
    'is_active',
    {
      type: 'boolean',
      meta: { interface: 'boolean', special: ['cast-boolean'] },
      schema: { default_value: true },
    },
  ],
];

const SITE_SEED = {
  site_name: 'SendEmail.ai',
  header_cta_label: 'Console',
  header_cta_url: 'https://app.sendemail.ai',
  footer_text: 'SendEmail.ai — email delivery & automation.',
};

const HEADER_SEED = [
  { location: 'header', group: null, label: 'Home', href: '/', visibility: 'both', sort: 10, open_in_new_tab: false, is_active: true },
  { location: 'header', group: null, label: 'Features', href: '/features', visibility: 'both', sort: 20, open_in_new_tab: false, is_active: true },
  { location: 'header', group: null, label: 'Pricing', href: '/pricing', visibility: 'both', sort: 30, open_in_new_tab: false, is_active: true },
  { location: 'header', group: null, label: 'Security', href: '/security', visibility: 'both', sort: 40, open_in_new_tab: false, is_active: true },
  { location: 'header', group: null, label: 'Docs', href: '/docs', visibility: 'both', sort: 50, open_in_new_tab: false, is_active: true },
  { location: 'header', group: null, label: 'Desktop only', href: '/features', visibility: 'desktop_only', sort: 60, open_in_new_tab: false, is_active: true },
  { location: 'header', group: null, label: 'Mobile only', href: '/docs', visibility: 'mobile_only', sort: 70, open_in_new_tab: false, is_active: true },
];

const VISIBILITY_PROBE_SEED = HEADER_SEED.filter(
  (item) => item.visibility === 'desktop_only' || item.visibility === 'mobile_only',
);

const WEB_READER_POLICIES = ['Public Reader Policy', 'Preview Reader Policy'];
const READ_COLLECTIONS = ['site_settings', 'navigation_items'];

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

function isBlank(value) {
  return value == null || (typeof value === 'string' && value.trim() === '');
}

function readEnvKey(key) {
  if (!existsSync(ENV_PATH)) return '';
  const hit = readFileSync(ENV_PATH, 'utf8')
    .split(/\r?\n/)
    .find((line) => line.startsWith(`${key}=`));
  return hit ? hit.slice(key.length + 1) : '';
}

async function collectionExists(token, collection) {
  try {
    await req('GET', `/collections/${collection}`, { token });
    return true;
  } catch (e) {
    if (e.status === 403 || e.status === 404) return false;
    throw e;
  }
}

async function ensureCollection(token, collection, meta = {}, fields = null) {
  if (await collectionExists(token, collection)) {
    console.log(`Collection exists: ${collection}`);
    return false;
  }
  const body = {
    collection,
    meta: { accountability: 'all', ...meta },
    schema: {},
  };
  if (Array.isArray(fields) && fields.length) body.fields = fields;
  await req('POST', '/collections', { token, body });
  console.log(`Created collection: ${collection}`);
  return true;
}

async function fieldExists(token, collection, field) {
  try {
    await req('GET', `/fields/${collection}/${field}`, { token });
    return true;
  } catch (e) {
    if (e.status === 403 || e.status === 404) return false;
    throw e;
  }
}

async function ensureField(token, collection, field, partial) {
  if (await fieldExists(token, collection, field)) return false;
  try {
    await req('POST', `/fields/${collection}`, {
      token,
      body: { field, ...partial },
    });
    console.log(`Created field: ${collection}.${field}`);
    return true;
  } catch (e) {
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
    if (e.status === 400 || e.status === 409) return false;
    throw e;
  }
}

async function saasPermissionFingerprint(token) {
  const perms = await req('GET', '/permissions?limit=-1', { token });
  const rows = (perms.data || [])
    .filter((p) => String(p.collection || '').startsWith('saas'))
    .map((p) => ({
      id: p.id,
      policy: typeof p.policy === 'object' ? p.policy?.id : p.policy,
      collection: p.collection,
      action: p.action,
    }))
    .sort((a, b) => String(a.id).localeCompare(String(b.id)));
  return JSON.stringify(rows);
}

async function findPolicyId(token, name) {
  const policies = await req('GET', '/policies?limit=-1', { token });
  return (policies.data || []).find((p) => p.name === name)?.id || null;
}

async function ensureReadPermissionIfMissing(token, policyId, collection) {
  const q = encodeURIComponent(
    JSON.stringify({
      _and: [{ policy: { _eq: policyId } }, { collection: { _eq: collection } }, { action: { _eq: 'read' } }],
    }),
  );
  const existing = await req('GET', `/permissions?filter=${q}&limit=1`, { token });
  if (existing?.data?.[0]?.id) {
    console.log(`Read permission already present: ${collection}`);
    return existing.data[0].id;
  }
  const created = await req('POST', '/permissions', {
    token,
    body: {
      policy: policyId,
      collection,
      action: 'read',
      fields: ['*'],
      permissions: {},
    },
  });
  console.log(`Granted read: ${collection}`);
  return created.data.id;
}

async function seedSiteSettingsIfEmpty(token) {
  await req('GET', '/items/site_settings', { token });
  const current = await req('GET', '/items/site_settings', { token });
  const row = current?.data || {};
  const patch = {};
  for (const [key, value] of Object.entries(SITE_SEED)) {
    if (isBlank(row[key])) patch[key] = value;
  }
  if (!Object.keys(patch).length) {
    console.log('site_settings chrome fields already have values — skip seed');
    return;
  }
  await req('PATCH', '/items/site_settings', { token, body: patch });
  console.log(`Seeded empty site_settings fields: ${Object.keys(patch).join(', ')}`);
}

async function findNavItem(token, label, visibility) {
  const q = new URLSearchParams({
    filter: JSON.stringify({
      _and: [{ label: { _eq: label } }, { visibility: { _eq: visibility } }],
    }),
    limit: '1',
    fields: 'id',
  });
  const existing = await req('GET', `/items/navigation_items?${q}`, { token });
  return existing?.data?.[0]?.id ?? null;
}

async function seedNavigationItemsIfEmpty(token) {
  const existing = await req('GET', '/items/navigation_items?limit=1&fields=id', { token });
  if (Array.isArray(existing?.data) && existing.data.length > 0) {
    console.log('navigation_items already has rows — skip full seed');
  } else {
    for (const item of HEADER_SEED) {
      await req('POST', '/items/navigation_items', { token, body: item });
    }
    console.log(`Seeded ${HEADER_SEED.length} header navigation_items`);
    return;
  }

  for (const item of VISIBILITY_PROBE_SEED) {
    const id = await findNavItem(token, item.label, item.visibility);
    if (id != null) {
      console.log(`Visibility probe already present: ${item.label}`);
      continue;
    }
    await req('POST', '/items/navigation_items', { token, body: item });
    console.log(`Seeded visibility probe: ${item.label}`);
  }
}

async function ensureChromeRevalidateFlow(token) {
  const secret = process.env.CMS_REVALIDATE_SECRET || readEnvKey('CMS_REVALIDATE_SECRET');
  if (!secret) {
    console.log('CMS_REVALIDATE_SECRET missing — skip chrome revalidate Flow. See directus/README.md.');
    return;
  }

  const flows = await req('GET', '/flows?limit=-1', { token });
  const name = 'CMS chrome revalidate';
  let flow = (flows.data || []).find((f) => f.name === name);
  if (!flow) {
    const created = await req('POST', '/flows', {
      token,
      body: {
        name,
        icon: 'bolt',
        color: '#6644FF',
        description: 'POST sendemail-web /api/revalidate when site_settings or navigation_items change.',
        status: 'active',
        trigger: 'event',
        accountability: 'all',
        options: {
          type: 'action',
          scope: ['items.update', 'items.create', 'items.delete'],
          collections: ['site_settings', 'navigation_items'],
        },
      },
    });
    flow = created.data;
    console.log('Created Flow: CMS chrome revalidate');
  } else {
    console.log('Flow already exists: CMS chrome revalidate');
  }

  const ops = await req(
    'GET',
    `/operations?filter=${encodeURIComponent(JSON.stringify({ flow: { _eq: flow.id } }))}&limit=-1`,
    { token },
  );
  let webhook = (ops.data || []).find((o) => o.type === 'request' && o.key === 'revalidate_chrome');
  if (!webhook) {
    const created = await req('POST', '/operations', {
      token,
      body: {
        name: 'Revalidate www chrome cache',
        key: 'revalidate_chrome',
        type: 'request',
        position_x: 19,
        position_y: 1,
        options: {
          method: 'POST',
          url: 'http://sendemail-web:8095/api/revalidate',
          headers: [
            { header: 'Content-Type', value: 'application/json' },
            { header: 'x-cms-revalidate-secret', value: secret },
          ],
          body: JSON.stringify({ tags: ['cms:settings', 'cms:nav'] }),
        },
        flow: flow.id,
      },
    });
    webhook = created.data;
    await req('PATCH', `/flows/${flow.id}`, {
      token,
      body: { operation: webhook.id, status: 'active' },
    });
    console.log('Attached chrome revalidate webhook.');
  }
}

async function main() {
  console.log(`Applying www nav/settings schema at ${BASE}`);
  const login = await req('POST', '/auth/login', {
    body: { email: EMAIL, password: PASSWORD },
  });
  const token = login.data.access_token;
  const saasBefore = await saasPermissionFingerprint(token);

  if (!(await collectionExists(token, 'site_settings'))) {
    await ensureCollection(token, 'site_settings', { icon: 'settings', singleton: true }, [INT_PK]);
  } else {
    console.log('Collection exists: site_settings');
  }

  for (const [field, partial] of SITE_CHROME_FIELDS) {
    await ensureField(token, 'site_settings', field, partial);
  }
  await ensureRelation(token, {
    collection: 'site_settings',
    field: 'logo_desktop',
    related_collection: 'directus_files',
    schema: { on_delete: 'SET NULL' },
  });
  await ensureRelation(token, {
    collection: 'site_settings',
    field: 'logo_mobile',
    related_collection: 'directus_files',
    schema: { on_delete: 'SET NULL' },
  });

  await ensureCollection(
    token,
    'navigation_items',
    { icon: 'menu', singleton: false, display_template: '{{label}} ({{location}})', sort_field: 'sort' },
    [INT_PK],
  );
  for (const [field, partial] of NAV_ITEM_FIELDS) {
    await ensureField(token, 'navigation_items', field, partial);
  }

  await seedSiteSettingsIfEmpty(token);
  await seedNavigationItemsIfEmpty(token);

  for (const policyName of WEB_READER_POLICIES) {
    const policyId = await findPolicyId(token, policyName);
    if (!policyId) {
      console.log(`Policy not found, skip read grant: ${policyName}`);
      continue;
    }
    for (const collection of READ_COLLECTIONS) {
      await ensureReadPermissionIfMissing(token, policyId, collection);
    }
  }

  await ensureChromeRevalidateFlow(token);

  const saasAfter = await saasPermissionFingerprint(token);
  if (saasBefore !== saasAfter) {
    throw new Error('saas_* permissions changed — aborting. Restore from backup if needed.');
  }
  console.log('saas_* permissions unchanged.');
  console.log('Done.');
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});

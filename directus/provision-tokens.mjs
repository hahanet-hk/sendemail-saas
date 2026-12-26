#!/usr/bin/env node
/**
 * Directus 11: create Reader/Previewer policies + permissions + access links,
 * mint static tokens into root .env, and attach a pages→revalidate Flow.
 * Does not print secret values.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
const BASE = (process.env.DIRECTUS_URL || 'http://127.0.0.1:8055').replace(/\/$/, '');
const EMAIL = process.env.DIRECTUS_ADMIN_EMAIL || process.env.ADMIN_EMAIL;
const PASSWORD = process.env.DIRECTUS_ADMIN_PASSWORD || process.env.ADMIN_PASSWORD;

if (!EMAIL || !PASSWORD) {
  console.error('Set DIRECTUS_ADMIN_EMAIL/DIRECTUS_ADMIN_PASSWORD or ADMIN_EMAIL/ADMIN_PASSWORD');
  process.exit(1);
}

const randomToken = () => randomBytes(32).toString('hex');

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

function upsertEnv(key, value) {
  const envPath = join(ROOT, '.env');
  const lines = readFileSync(envPath, 'utf8').split(/\r?\n/);
  let found = false;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].startsWith(`${key}=`)) {
      lines[i] = `${key}=${value}`;
      found = true;
      break;
    }
  }
  if (!found) lines.push(`${key}=${value}`);
  writeFileSync(envPath, lines.join('\n'), 'utf8');
}

function readEnv(key) {
  const hit = readFileSync(join(ROOT, '.env'), 'utf8')
    .split(/\r?\n/)
    .find((l) => l.startsWith(`${key}=`));
  return hit ? hit.slice(key.length + 1) : '';
}

const CONTENT_COLLECTIONS = [
  'pages',
  'pages_translations',
  'pages_blocks',
  'languages',
  'navigation',
  'navigation_translations',
  'navigation_items',
  'site_settings',
  'block_hero',
  'block_hero_translations',
  'block_columns',
  'block_columns_translations',
  'block_richtext',
  'block_richtext_translations',
  'block_faq',
  'block_faq_translations',
  'block_cta',
  'block_cta_translations',
  'block_pricing',
  'block_pricing_translations',
  'directus_files',
  'supported_currencies',
];

const API_SERVER_COLLECTIONS = [
  'pages',
  'pages_translations',
  'pages_blocks',
  'languages',
  'navigation',
  'navigation_translations',
  'site_settings',
  'supported_currencies',
  'ops_settings',
  'block_hero',
  'block_hero_translations',
  'block_columns',
  'block_columns_translations',
  'block_richtext',
  'block_richtext_translations',
  'block_faq',
  'block_faq_translations',
  'block_cta',
  'block_cta_translations',
  'block_pricing',
  'block_pricing_translations',
  'directus_files',
];

async function ensureRole(token, name, description) {
  const roles = await req('GET', '/roles?limit=-1', { token });
  const existing = (roles.data || []).find((r) => r.name === name);
  if (existing) return existing.id;
  const created = await req('POST', '/roles', {
    token,
    body: {
      name,
      icon: 'verified_user',
      description,
      admin_access: false,
      app_access: false,
    },
  });
  return created.data.id;
}

async function ensurePolicy(token, name, description) {
  const policies = await req('GET', '/policies?limit=-1', { token });
  const existing = (policies.data || []).find((p) => p.name === name);
  if (existing) return existing.id;
  const created = await req('POST', '/policies', {
    token,
    body: {
      name,
      icon: 'policy',
      description,
      admin_access: false,
      app_access: false,
    },
  });
  return created.data.id;
}

async function ensureAccess(token, roleId, policyId) {
  const access = await req('GET', '/access?limit=-1', { token });
  const existing = (access.data || []).find((a) => {
    const role = typeof a.role === 'object' ? a.role?.id : a.role;
    const policy = typeof a.policy === 'object' ? a.policy?.id : a.policy;
    return role === roleId && policy === policyId;
  });
  if (existing) return existing.id;
  const created = await req('POST', '/access', {
    token,
    body: { role: roleId, policy: policyId, sort: 1 },
  });
  return created.data.id;
}

async function ensurePermission(token, policyId, collection, action, filter = null) {
  const q = encodeURIComponent(
    JSON.stringify({
      _and: [{ policy: { _eq: policyId } }, { collection: { _eq: collection } }, { action: { _eq: action } }],
    }),
  );
  const existing = await req('GET', `/permissions?filter=${q}&limit=1`, { token });
  if (existing?.data?.[0]?.id) {
    await req('PATCH', `/permissions/${existing.data[0].id}`, {
      token,
      body: {
        fields: ['*'],
        permissions: filter || {},
      },
    });
    return existing.data[0].id;
  }
  const body = {
    policy: policyId,
    collection,
    action,
    fields: ['*'],
    permissions: filter || {},
  };
  const created = await req('POST', '/permissions', { token, body });
  return created.data.id;
}

async function ensureTokenUser(token, { email, roleId, staticToken, label }) {
  const filter = encodeURIComponent(JSON.stringify({ email: { _eq: email } }));
  const existing = await req('GET', `/users?filter=${filter}&limit=1&fields=id`, { token });
  const user = existing?.data?.[0];
  const body = {
    role: roleId,
    status: 'active',
    token: staticToken,
    first_name: label,
  };
  if (user?.id) {
    await req('PATCH', `/users/${user.id}`, { token, body });
    return user.id;
  }
  const created = await req('POST', '/users', {
    token,
    body: {
      ...body,
      email,
      password: randomToken(),
      provider: 'default',
    },
  });
  return created.data.id;
}

async function ensurePublishFlow(token) {
  const secret = readEnv('CMS_REVALIDATE_SECRET');
  if (!secret) {
    console.log('CMS_REVALIDATE_SECRET missing — skip Flow create.');
    return;
  }

  const flows = await req('GET', '/flows?limit=-1', { token });
  const name = 'CMS publish revalidate';
  let flow = (flows.data || []).find((f) => f.name === name);
  if (!flow) {
    const created = await req('POST', '/flows', {
      token,
      body: {
        name,
        icon: 'bolt',
        color: '#6644FF',
        description: 'POST sendemail-web /api/revalidate on pages create/update. Tighten to published-only in admin.',
        status: 'active',
        trigger: 'event',
        accountability: 'all',
        options: {
          type: 'action',
          scope: ['items.update', 'items.create'],
          collections: ['pages'],
        },
      },
    });
    flow = created.data;
    console.log('Created Flow: CMS publish revalidate');
  } else {
    console.log('Flow already exists: CMS publish revalidate');
  }

  const ops = await req(
    'GET',
    `/operations?filter=${encodeURIComponent(JSON.stringify({ flow: { _eq: flow.id } }))}&limit=-1`,
    { token },
  );
  let webhook = (ops.data || []).find((o) => o.type === 'request' && o.key === 'revalidate_next');
  if (!webhook) {
    const created = await req('POST', '/operations', {
      token,
      body: {
        name: 'Revalidate Next cache',
        key: 'revalidate_next',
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
          body: JSON.stringify({
            tags: ['cms:page:{{$trigger.payload.slug}}', 'cms:sitemap'],
          }),
        },
        flow: flow.id,
      },
    });
    webhook = created.data;
    console.log('Attached webhook operation to Flow.');
  }

  let condition = (ops.data || []).find((o) => o.type === 'condition' && o.key === 'only_published');
  const conditionOpts = {
    filter: {
      $trigger: {
        payload: {
          status: { _eq: 'published' },
        },
      },
    },
  };
  if (!condition) {
    const created = await req('POST', '/operations', {
      token,
      body: {
        name: 'Only when published',
        key: 'only_published',
        type: 'condition',
        position_x: 1,
        position_y: 1,
        options: conditionOpts,
        resolve: webhook.id,
        reject: null,
        flow: flow.id,
      },
    });
    condition = created.data;
    console.log('Attached published-only condition before webhook.');
  } else {
    await req('PATCH', `/operations/${condition.id}`, {
      token,
      body: { options: conditionOpts, resolve: webhook.id, reject: null },
    });
  }
  await req('PATCH', `/flows/${flow.id}`, {
    token,
    body: { operation: condition.id, status: 'active' },
  });
}

async function main() {
  console.log(`Provisioning against ${BASE}`);
  const login = await req('POST', '/auth/login', {
    body: { email: EMAIL, password: PASSWORD },
  });
  const token = login.data.access_token;

  const readerRole = await ensureRole(
    token,
    'Public Reader',
    'Static token role: read published marketing content only.',
  );
  const previewRole = await ensureRole(
    token,
    'Preview Reader',
    'Static token role: read draft + published marketing content.',
  );
  const apiRole = await ensureRole(
    token,
    'API Server',
    'Server-only token: read marketing content, display currencies, and ops_settings.',
  );

  const readerPolicy = await ensurePolicy(
    token,
    'Public Reader Policy',
    'Read published pages (+ related blocks/nav/settings) and public display currencies.',
  );
  const previewPolicy = await ensurePolicy(
    token,
    'Preview Reader Policy',
    'Read draft + published marketing content and public display currencies.',
  );
  const apiPolicy = await ensurePolicy(
    token,
    'API Server Policy',
    'Server-only read of marketing content, supported_currencies, languages, and ops_settings.',
  );

  await ensureAccess(token, readerRole, readerPolicy);
  await ensureAccess(token, previewRole, previewPolicy);
  await ensureAccess(token, apiRole, apiPolicy);

  for (const collection of CONTENT_COLLECTIONS) {
    const publishedOnly = collection === 'pages' ? { status: { _eq: 'published' } } : null;
    await ensurePermission(token, readerPolicy, collection, 'read', publishedOnly);
    await ensurePermission(token, previewPolicy, collection, 'read', null);
  }
  for (const collection of API_SERVER_COLLECTIONS) {
    await ensurePermission(token, apiPolicy, collection, 'read', null);
  }

  for (const policyId of [readerPolicy, previewPolicy]) {
    const perms = await req(
      'GET',
      `/permissions?filter=${encodeURIComponent(JSON.stringify({ policy: { _eq: policyId } }))}&limit=-1`,
      { token },
    );
    for (const perm of perms.data || []) {
      if (perm.collection === 'ops_settings' && perm.id) {
        await req('DELETE', `/permissions/${perm.id}`, { token });
      }
    }
  }

  if (!readEnv('CMS_REVALIDATE_SECRET')) {
    upsertEnv('CMS_REVALIDATE_SECRET', randomToken());
    console.log('Wrote CMS_REVALIDATE_SECRET (generated; value not printed)');
  }
  if (!readEnv('CMS_PREVIEW_SECRET')) {
    upsertEnv('CMS_PREVIEW_SECRET', randomToken());
    console.log('Wrote CMS_PREVIEW_SECRET (generated; value not printed)');
  }
  upsertEnv('DIRECTUS_URL', process.env.DIRECTUS_CLIENT_URL || 'http://global-directus:8055');

  const existingRead = readEnv('DIRECTUS_READ_TOKEN');
  const existingPreview = readEnv('DIRECTUS_PREVIEW_TOKEN');
  const existingApi = readEnv('DIRECTUS_API_TOKEN');
  const readToken = existingRead || randomToken();
  const previewToken = existingPreview || randomToken();
  const apiToken = existingApi || randomToken();

  await ensureTokenUser(token, {
    email: 'cms-read-token@sendemail.ai',
    roleId: readerRole,
    staticToken: readToken,
    label: 'CMS Read Token',
  });
  await ensureTokenUser(token, {
    email: 'cms-preview-token@sendemail.ai',
    roleId: previewRole,
    staticToken: previewToken,
    label: 'CMS Preview Token',
  });
  await ensureTokenUser(token, {
    email: 'cms-api-token@sendemail.ai',
    roleId: apiRole,
    staticToken: apiToken,
    label: 'API Server Token',
  });

  upsertEnv('DIRECTUS_READ_TOKEN', readToken);
  upsertEnv('DIRECTUS_PREVIEW_TOKEN', previewToken);
  upsertEnv('DIRECTUS_API_TOKEN', apiToken);
  console.log(`Wrote DIRECTUS_READ_TOKEN (len=${readToken.length}${existingRead ? ', reused' : ''})`);
  console.log(`Wrote DIRECTUS_PREVIEW_TOKEN (len=${previewToken.length}${existingPreview ? ', reused' : ''})`);
  console.log(`Wrote DIRECTUS_API_TOKEN (len=${apiToken.length}${existingApi ? ', reused' : ''})`);

  await ensurePublishFlow(token);
  console.log('Done.');
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});

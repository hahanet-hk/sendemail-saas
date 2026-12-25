#!/usr/bin/env node
/**
 * Local harden: Flow condition (published-only) + Editor content CRUD policy.
 * Requires DIRECTUS_URL, and DIRECTUS_ADMIN_EMAIL/DIRECTUS_ADMIN_PASSWORD
 * (or ADMIN_EMAIL/ADMIN_PASSWORD from the independent Directus .env).
 * Does not print secrets.
 */
const BASE = (process.env.DIRECTUS_URL || 'http://127.0.0.1:8055').replace(/\/$/, '');
const EMAIL = process.env.DIRECTUS_ADMIN_EMAIL || process.env.ADMIN_EMAIL;
const PASSWORD = process.env.DIRECTUS_ADMIN_PASSWORD || process.env.ADMIN_PASSWORD;

if (!EMAIL || !PASSWORD) {
  console.error('Set DIRECTUS_ADMIN_EMAIL/DIRECTUS_ADMIN_PASSWORD or ADMIN_EMAIL/ADMIN_PASSWORD');
  process.exit(1);
}

const CONTENT_COLLECTIONS = [
  'pages',
  'pages_translations',
  'pages_blocks',
  'languages',
  'navigation',
  'navigation_translations',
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
];

const EDITOR_DENIED_COLLECTIONS = [
  'ops_settings',
  'supported_currencies',
  'directus_users',
  'directus_permissions',
  'directus_roles',
  'directus_policies',
  'directus_access',
  'directus_flows',
  'directus_operations',
  'directus_revisions',
  'saas_ops_kpis',
  'saas_tenants',
  'saas_audit_logs',
  'saas_quota_reset_logs',
  'saas_ops_commands',
];

const ACTIONS = ['create', 'read', 'update', 'delete'];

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
    throw err;
  }
  return data;
}

async function ensurePolicy(token, name, description) {
  const policies = await req('GET', '/policies?limit=-1', { token });
  const existing = (policies.data || []).find((p) => p.name === name);
  if (existing) {
    await req('PATCH', `/policies/${existing.id}`, {
      token,
      body: {
        description,
        admin_access: false,
        app_access: true,
      },
    });
    return existing.id;
  }
  const created = await req('POST', '/policies', {
    token,
    body: {
      name,
      icon: 'edit',
      description,
      admin_access: false,
      app_access: true,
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

async function ensurePermission(token, policyId, collection, action) {
  const q = encodeURIComponent(
    JSON.stringify({
      _and: [{ policy: { _eq: policyId } }, { collection: { _eq: collection } }, { action: { _eq: action } }],
    }),
  );
  const existing = await req('GET', `/permissions?filter=${q}&limit=1`, { token });
  if (existing?.data?.[0]?.id) {
    await req('PATCH', `/permissions/${existing.data[0].id}`, {
      token,
      body: { fields: ['*'], permissions: {} },
    });
    return existing.data[0].id;
  }
  const created = await req('POST', '/permissions', {
    token,
    body: {
      policy: policyId,
      collection,
      action,
      fields: ['*'],
      permissions: {},
    },
  });
  return created.data.id;
}

async function hardenFlow(token) {
  const flows = await req('GET', '/flows?limit=-1', { token });
  const flow = (flows.data || []).find((f) => f.name === 'CMS publish revalidate');
  if (!flow) throw new Error('Flow CMS publish revalidate not found');

  const ops = await req(
    'GET',
    `/operations?filter=${encodeURIComponent(JSON.stringify({ flow: { _eq: flow.id } }))}&limit=-1`,
    { token },
  );
  const list = ops.data || [];
  let webhook = list.find((o) => o.type === 'request' && (o.key === 'revalidate_next' || /revalidate/i.test(o.name)));
  if (!webhook) throw new Error('Revalidate webhook operation not found');

  let condition = list.find((o) => o.type === 'condition' && o.key === 'only_published');
  const conditionBody = {
    name: 'Only when published',
    key: 'only_published',
    type: 'condition',
    position_x: 1,
    position_y: 1,
    options: {
      filter: {
        $trigger: {
          payload: {
            status: { _eq: 'published' },
          },
        },
      },
    },
    resolve: webhook.id,
    reject: null,
    flow: flow.id,
  };

  if (condition) {
    await req('PATCH', `/operations/${condition.id}`, {
      token,
      body: {
        options: conditionBody.options,
        resolve: webhook.id,
        reject: null,
      },
    });
    console.log('Updated existing only_published condition');
  } else {
    const created = await req('POST', '/operations', { token, body: conditionBody });
    condition = created.data;
    console.log('Created only_published condition');
  }

  // Ensure webhook is not the flow entry if condition should run first
  await req('PATCH', `/flows/${flow.id}`, {
    token,
    body: { operation: condition.id, status: 'active' },
  });

  // Keep webhook options intact; clear its resolve chain noise
  await req('PATCH', `/operations/${webhook.id}`, {
    token,
    body: {
      position_x: 19,
      position_y: 1,
      resolve: null,
      reject: null,
    },
  });

  console.log('Flow entry → condition → webhook (published only)');
}

async function hardenEditor(token) {
  const roles = await req('GET', '/roles?limit=-1', { token });
  let editor = (roles.data || []).find((r) => r.name === 'Editor');
  if (!editor) {
    const created = await req('POST', '/roles', {
      token,
      body: {
        name: 'Editor',
        icon: 'edit',
        description: 'Marketing content editors; no schema/tokens.',
        admin_access: false,
        app_access: true,
      },
    });
    editor = created.data;
  } else {
    await req('PATCH', `/roles/${editor.id}`, {
      token,
      body: { admin_access: false, app_access: true },
    });
  }

  const policyId = await ensurePolicy(
    token,
    'Editor Policy',
    'CRUD marketing content collections; no admin schema/tokens.',
  );
  await ensureAccess(token, editor.id, policyId);

  for (const collection of CONTENT_COLLECTIONS) {
    for (const action of ACTIONS) {
      await ensurePermission(token, policyId, collection, action);
    }
  }

  const denied = await req(
    'GET',
    `/permissions?filter=${encodeURIComponent(JSON.stringify({ policy: { _eq: policyId } }))}&limit=-1`,
    { token },
  );
  for (const perm of denied.data || []) {
    if (EDITOR_DENIED_COLLECTIONS.includes(perm.collection) && perm.id) {
      await req('DELETE', `/permissions/${perm.id}`, { token });
    }
  }
  console.log(`Editor policy permissions ensured (${CONTENT_COLLECTIONS.length} collections × ${ACTIONS.length} actions)`);
  console.log('Editor denied ops_settings, supported_currencies, users, permissions, tokens');
}

async function main() {
  console.log(`Hardening Directus at ${BASE}`);
  const login = await req('POST', '/auth/login', {
    body: { email: EMAIL, password: PASSWORD },
  });
  const token = login.data.access_token;
  await hardenFlow(token);
  await hardenEditor(token);
  console.log('Done.');
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});

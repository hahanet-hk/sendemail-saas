#!/usr/bin/env node
/**
 * Create Directus saas_* billing-ops collections, permissions, Flow, and
 * optional Administrator user. Does not print secrets, tokens, or passwords.
 *
 * Directus DB user must NOT receive sendemail_saas grants.
 * Projections are copies inside directus_sendemail, written only by sendemail-api
 * using DIRECTUS_OPS_TOKEN (SaaS Ops Sync). Administrator may read projections
 * and create saas_ops_commands.
 *
 * Flow mechanism: request URL is internal http://sendemail-api:8096.
 * Header value is {{$env.DIRECTUS_OPS_SECRET}} (FLOWS_ENV_ALLOW_LIST), never a
 * plaintext secret in directus_operations.options. sendemail-api also polls
 * pending commands with DIRECTUS_OPS_TOKEN.
 */
import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';

const BASE = (process.env.DIRECTUS_URL || 'http://127.0.0.1:8055').replace(/\/$/, '');
const EMAIL = process.env.DIRECTUS_ADMIN_EMAIL || process.env.ADMIN_EMAIL;
const PASSWORD = process.env.DIRECTUS_ADMIN_PASSWORD || process.env.ADMIN_PASSWORD;
const ENV_PATH = process.env.SENDEMAIL_ENV_PATH || '';
const NEW_ADMIN_EMAIL = process.env.NEW_DIRECTUS_ADMIN_EMAIL || '';
const NEW_ADMIN_PASSWORD = process.env.NEW_DIRECTUS_ADMIN_PASSWORD || '';

if (!EMAIL || !PASSWORD) {
  console.error('Set DIRECTUS_ADMIN_EMAIL/DIRECTUS_ADMIN_PASSWORD or ADMIN_EMAIL/ADMIN_PASSWORD');
  process.exit(1);
}

const SAAS_COLLECTIONS = [
  'saas_ops_kpis',
  'saas_tenants',
  'saas_audit_logs',
  'saas_quota_reset_logs',
  'saas_ops_commands',
];
const PROJECTION_COLLECTIONS = [
  'saas_ops_kpis',
  'saas_tenants',
  'saas_audit_logs',
  'saas_quota_reset_logs',
];
const DENY_POLICIES = [
  'Editor Policy',
  'Public Reader Policy',
  'Preview Reader Policy',
  'API Server Policy',
  'Staff Policy',
];
const SYSTEM_LOCK = [
  'directus_flows',
  'directus_operations',
  'directus_revisions',
];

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
  const data = await req('POST', '/auth/login', { body: { email: EMAIL, password: PASSWORD } });
  return data.data.access_token;
}

async function ensureCollection(token, collection, meta = {}, fields = null) {
  try {
    await req('GET', `/collections/${collection}`, { token });
    await req('PATCH', `/collections/${collection}`, { token, body: { meta } });
    return false;
  } catch (e) {
    if (e.status !== 403 && e.status !== 404) throw e;
  }
  const body = { collection, meta: { accountability: 'all', ...meta }, schema: {} };
  if (Array.isArray(fields) && fields.length) body.fields = fields;
  await req('POST', '/collections', { token, body });
  return true;
}

async function ensureField(token, collection, field, partial) {
  try {
    await req('GET', `/fields/${collection}/${field}`, { token });
    await req('PATCH', `/fields/${collection}/${field}`, { token, body: partial });
    return false;
  } catch (e) {
    if (e.status !== 403 && e.status !== 404) throw e;
  }
  try {
    await req('POST', `/fields/${collection}`, { token, body: { field, ...partial } });
    return true;
  } catch (e) {
    if (e.status === 400 || e.status === 409) return false;
    throw e;
  }
}

const INT_PK_MANUAL = {
  field: 'id',
  type: 'integer',
  meta: { hidden: true, readonly: true, interface: 'input' },
  schema: { is_primary_key: true, has_auto_increment: false },
};
const UUID_PK = {
  field: 'id',
  type: 'uuid',
  meta: { hidden: true, readonly: true, interface: 'input', special: ['uuid'] },
  schema: { is_primary_key: true, length: 36, has_auto_increment: false },
};

function readonlyField(type, extra = {}) {
  return {
    type,
    meta: { readonly: true, interface: extra.interface || 'input', ...(extra.meta || {}) },
    schema: extra.schema || {},
  };
}

async function ensurePolicy(token, name, description, { appAccess = false } = {}) {
  const policies = await req('GET', '/policies?limit=-1', { token });
  const existing = (policies.data || []).find((p) => p.name === name);
  if (existing) return existing.id;
  const created = await req('POST', '/policies', {
    token,
    body: { name, icon: 'policy', description, admin_access: false, app_access: appAccess },
  });
  return created.data.id;
}

async function ensureRole(token, name, description) {
  const roles = await req('GET', '/roles?limit=-1', { token });
  const existing = (roles.data || []).find((r) => r.name === name);
  if (existing) return existing.id;
  const created = await req('POST', '/roles', {
    token,
    body: { name, icon: 'sync', description, admin_access: false, app_access: false },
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

async function ensurePermission(token, policyId, collection, action, extra = {}) {
  const q = encodeURIComponent(
    JSON.stringify({
      _and: [{ policy: { _eq: policyId } }, { collection: { _eq: collection } }, { action: { _eq: action } }],
    }),
  );
  const existing = await req('GET', `/permissions?filter=${q}&limit=1`, { token });
  const body = {
    policy: policyId,
    collection,
    action,
    fields: extra.fields || ['*'],
    permissions: extra.permissions || {},
    validation: extra.validation || {},
    presets: extra.presets || null,
  };
  if (existing?.data?.[0]?.id) {
    await req('PATCH', `/permissions/${existing.data[0].id}`, { token, body });
    return existing.data[0].id;
  }
  const created = await req('POST', '/permissions', { token, body });
  return created.data.id;
}

async function deletePolicyCollectionPerms(token, policyName, collections) {
  const policies = await req('GET', '/policies?limit=-1', { token });
  const policy = (policies.data || []).find((p) => p.name === policyName);
  if (!policy) return 0;
  const perms = await req(
    'GET',
    `/permissions?filter=${encodeURIComponent(JSON.stringify({ policy: { _eq: policy.id } }))}&limit=-1`,
    { token },
  );
  let removed = 0;
  for (const perm of perms.data || []) {
    if (collections.includes(perm.collection) && perm.id) {
      await req('DELETE', `/permissions/${perm.id}`, { token });
      removed += 1;
    }
  }
  return removed;
}

function readEnvFile(path) {
  if (!path || !existsSync(path)) return [];
  return readFileSync(path, 'utf8').split(/\r?\n/);
}

function envValue(lines, key) {
  const hit = lines.find((l) => l.startsWith(`${key}=`));
  return hit ? hit.slice(key.length + 1) : '';
}

function upsertEnvFile(path, key, value) {
  if (!path) return;
  const lines = existsSync(path) ? readFileSync(path, 'utf8').split(/\r?\n/) : [];
  let found = false;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].startsWith(`${key}=`)) {
      lines[i] = `${key}=${value}`;
      found = true;
      break;
    }
  }
  if (!found) lines.push(`${key}=${value}`);
  writeFileSync(path, lines.join('\n'), 'utf8');
}

async function ensureSaasCollections(token) {
  await ensureCollection(
    token,
    'saas_ops_kpis',
    {
      icon: 'monitoring',
      singleton: true,
      note: 'Read-only KPI projection. Written only by sendemail-api.',
      display_template: 'Tenants {{total_tenants}}',
    },
    [INT_PK_MANUAL],
  );
  for (const [field, type] of [
    ['total_tenants', 'integer'],
    ['frozen_tenants', 'integer'],
    ['total_emails_dispatched', 'bigInteger'],
    ['gross_revenue_paid', 'float'],
    ['synced_at', 'timestamp'],
  ]) {
    await ensureField(token, 'saas_ops_kpis', field, readonlyField(type));
  }

  await ensureCollection(
    token,
    'saas_tenants',
    {
      icon: 'apartment',
      note: 'Read-only tenant projection. No api_token / mw_api_key / mw_customer_uid.',
      display_template: '{{id}} {{name}}',
    },
    [INT_PK_MANUAL],
  );
  const tenantFields = [
    ['name', 'string'],
    ['email', 'string'],
    ['status', 'string'],
    ['plan_tier', 'string'],
    ['billing_currency', 'string'],
    ['monthly_quota', 'integer'],
    ['used_quota', 'integer'],
    ['credit_balance', 'integer'],
    ['reputation_score', 'integer'],
    ['hourly_limit', 'integer'],
    ['sending_frozen_at', 'timestamp'],
    ['freeze_reason', 'string'],
    ['created_at', 'timestamp'],
    ['synced_at', 'timestamp'],
  ];
  for (const [field, type] of tenantFields) {
    await ensureField(token, 'saas_tenants', field, readonlyField(type));
  }

  await ensureCollection(
    token,
    'saas_audit_logs',
    { icon: 'history', note: 'Read-only SuperAdmin audit projection.', display_template: '{{action}} {{actor_email}}' },
    [INT_PK_MANUAL],
  );
  for (const [field, type] of [
    ['actor_email', 'string'],
    ['target_tenant_id', 'integer'],
    ['action', 'string'],
    ['details', 'text'],
    ['created_at', 'timestamp'],
  ]) {
    await ensureField(token, 'saas_audit_logs', field, readonlyField(type));
  }

  await ensureCollection(
    token,
    'saas_quota_reset_logs',
    { icon: 'restart_alt', note: 'Read-only quota reset projection. details_json emails redacted.', display_template: '{{cycle_key}}' },
    [INT_PK_MANUAL],
  );
  for (const [field, type] of [
    ['cycle_key', 'string'],
    ['tenants_reset_count', 'integer'],
    ['total_quota_cleared', 'bigInteger'],
    ['details_redacted', 'text'],
    ['executed_at', 'timestamp'],
  ]) {
    await ensureField(token, 'saas_quota_reset_logs', field, readonlyField(type));
  }

  await ensureCollection(
    token,
    'saas_ops_commands',
    {
      icon: 'rule',
      note: 'Administrator creates commands. sendemail-api applies them. Do not edit projections.',
      display_template: '{{action}} tenant {{tenant_id}} ({{status}})',
    },
    [UUID_PK],
  );
  await ensureField(token, 'saas_ops_commands', 'command_uid', {
    type: 'string',
    meta: { interface: 'input', note: 'Idempotency key. Leave blank to use the row id.', width: 'half' },
    schema: { length: 64 },
  });
  await ensureField(token, 'saas_ops_commands', 'action', {
    type: 'string',
    meta: {
      interface: 'select-dropdown',
      required: true,
      options: {
        choices: [
          { text: 'Add credits', value: 'add_credits' },
          { text: 'Set monthly quota', value: 'set_quota' },
          { text: 'Freeze tenant', value: 'freeze' },
          { text: 'Unfreeze tenant', value: 'unfreeze' },
        ],
      },
      width: 'half',
    },
    schema: { length: 32, is_nullable: false },
  });
  await ensureField(token, 'saas_ops_commands', 'tenant_id', {
    type: 'integer',
    meta: { interface: 'input', required: true, width: 'half' },
    schema: { is_nullable: false },
  });
  await ensureField(token, 'saas_ops_commands', 'add_credits', {
    type: 'integer',
    meta: { interface: 'input', note: 'Custom amount. Empty + add_credits defaults to 5000.', width: 'half' },
    schema: {},
  });
  await ensureField(token, 'saas_ops_commands', 'new_quota', {
    type: 'integer',
    meta: { interface: 'input', width: 'half' },
    schema: {},
  });
  await ensureField(token, 'saas_ops_commands', 'reason', {
    type: 'string',
    meta: { interface: 'input' },
    schema: { length: 255 },
  });
  await ensureField(token, 'saas_ops_commands', 'actor_email', {
    type: 'string',
    meta: { interface: 'input', readonly: true, note: 'Filled from Directus user email by API if blank.' },
    schema: { length: 190 },
  });
  await ensureField(token, 'saas_ops_commands', 'status', {
    type: 'string',
    meta: {
      interface: 'select-dropdown',
      readonly: true,
      options: {
        choices: [
          { text: 'Pending', value: 'pending' },
          { text: 'Accepted', value: 'accepted' },
          { text: 'Failed', value: 'failed' },
        ],
      },
    },
    schema: { length: 16, default_value: 'pending' },
  });
  await ensureField(token, 'saas_ops_commands', 'error_message', {
    type: 'string',
    meta: { interface: 'input', readonly: true },
    schema: { length: 255 },
  });
  await ensureField(token, 'saas_ops_commands', 'result_json', {
    type: 'text',
    meta: { interface: 'input-multiline', readonly: true },
    schema: {},
  });
  await ensureField(token, 'saas_ops_commands', 'processed_at', {
    type: 'timestamp',
    meta: { interface: 'datetime', readonly: true },
    schema: {},
  });
  await ensureField(token, 'saas_ops_commands', 'user_created', {
    type: 'uuid',
    meta: { special: ['user-created'], interface: 'select-dropdown-m2o', readonly: true, hidden: true },
    schema: {},
  });
  await ensureField(token, 'saas_ops_commands', 'date_created', {
    type: 'timestamp',
    meta: { special: ['date-created'], interface: 'datetime', readonly: true, hidden: true },
    schema: {},
  });
}

async function ensureOpsSyncIdentity(token) {
  const roleId = await ensureRole(
    token,
    'SaaS Ops Sync',
    'Server-only Directus identity for sendemail-api projection writes. Not API Server.',
  );
  const policyId = await ensurePolicy(
    token,
    'SaaS Ops Sync Policy',
    'Write saas_* projections and update command status. No marketing CMS.',
  );
  await ensureAccess(token, roleId, policyId);

  for (const collection of PROJECTION_COLLECTIONS) {
    for (const action of ['create', 'read', 'update']) {
      await ensurePermission(token, policyId, collection, action);
    }
  }
  await ensurePermission(token, policyId, 'saas_ops_commands', 'read');
  await ensurePermission(token, policyId, 'saas_ops_commands', 'update');
  await ensurePermission(token, policyId, 'directus_users', 'read', { fields: ['id', 'email'] });

  const lines = readEnvFile(ENV_PATH);
  let opsToken = envValue(lines, 'DIRECTUS_OPS_TOKEN') || process.env.DIRECTUS_OPS_TOKEN || '';
  if (!opsToken) opsToken = randomBytes(32).toString('hex');

  const filter = encodeURIComponent(JSON.stringify({ email: { _eq: 'saas-ops-sync@sendemail.ai' } }));
  const existing = await req('GET', `/users?filter=${filter}&limit=1&fields=id`, { token });
  const user = existing?.data?.[0];
  const body = {
    role: roleId,
    status: 'active',
    token: opsToken,
    first_name: 'SaaS Ops Sync',
  };
  if (user?.id) {
    await req('PATCH', `/users/${user.id}`, { token, body });
  } else {
    await req('POST', '/users', {
      token,
      body: { ...body, email: 'saas-ops-sync@sendemail.ai', password: randomBytes(24).toString('hex'), provider: 'default' },
    });
  }

  if (ENV_PATH) {
    upsertEnvFile(ENV_PATH, 'DIRECTUS_OPS_TOKEN', opsToken);
    if (!envValue(readEnvFile(ENV_PATH), 'DIRECTUS_OPS_SECRET')) {
      upsertEnvFile(ENV_PATH, 'DIRECTUS_OPS_SECRET', randomBytes(32).toString('hex'));
      console.log('Wrote DIRECTUS_OPS_SECRET (generated; value not printed)');
    } else {
      console.log('DIRECTUS_OPS_SECRET already present (value not printed)');
    }
    console.log(`Wrote DIRECTUS_OPS_TOKEN (len=${opsToken.length}; value not printed)`);
  }
  return opsToken;
}

async function ensureAdminPermissions(token) {
  const policies = await req('GET', '/policies?limit=-1', { token });
  const adminPolicy = (policies.data || []).find((p) => p.admin_access === true || p.name === 'Administrator');
  // Administrator role uses admin_access and bypasses collection permissions.
  // Still record explicit read/create rows for documentation if a non-admin policy is named Administrator.
  if (adminPolicy && adminPolicy.admin_access !== true) {
    for (const collection of PROJECTION_COLLECTIONS) {
      await ensurePermission(token, adminPolicy.id, collection, 'read');
    }
    await ensurePermission(token, adminPolicy.id, 'saas_ops_commands', 'read');
    await ensurePermission(token, adminPolicy.id, 'saas_ops_commands', 'create', {
      presets: { status: 'pending' },
    });
  }

  for (const name of DENY_POLICIES) {
    const removed = await deletePolicyCollectionPerms(token, name, [...SAAS_COLLECTIONS, ...SYSTEM_LOCK]);
    console.log(`Denied ${name} on saas_* / flows / revisions (removed ${removed} permission rows)`);
  }
}

async function ensureOpsFlow(token) {
  const flows = await req('GET', '/flows?limit=-1', { token });
  const name = 'SaaS ops command process';
  let flow = (flows.data || []).find((f) => f.name === name);
  const flowBody = {
    name,
    icon: 'bolt',
    color: '#0F766E',
    description:
      'On saas_ops_commands create, POST internal sendemail-api. Secret comes from $env, not stored in Flow rows.',
    status: 'active',
    trigger: 'event',
    accountability: 'all',
    options: {
      type: 'action',
      scope: ['items.create'],
      collections: ['saas_ops_commands'],
    },
  };
  if (!flow) {
    const created = await req('POST', '/flows', { token, body: flowBody });
    flow = created.data;
    console.log('Created Flow: SaaS ops command process');
  } else {
    await req('PATCH', `/flows/${flow.id}`, { token, body: flowBody });
    console.log('Updated Flow: SaaS ops command process');
  }

  const ops = await req(
    'GET',
    `/operations?filter=${encodeURIComponent(JSON.stringify({ flow: { _eq: flow.id } }))}&limit=-1`,
    { token },
  );
  let webhook = (ops.data || []).find((o) => o.type === 'request' && o.key === 'process_ops_command');
  const webhookOptions = {
    method: 'POST',
    url: 'http://sendemail-api:8096/api/v1/internal/directus-ops/process-pending',
    headers: [
      { header: 'Content-Type', value: 'application/json' },
      { header: 'x-directus-ops-secret', value: '{{$env.DIRECTUS_OPS_SECRET}}' },
    ],
    body: JSON.stringify({ source: 'directus-flow', collection: 'saas_ops_commands' }),
  };
  if (!webhook) {
    const created = await req('POST', '/operations', {
      token,
      body: {
        name: 'Process pending ops commands',
        key: 'process_ops_command',
        type: 'request',
        position_x: 19,
        position_y: 1,
        options: webhookOptions,
        flow: flow.id,
      },
    });
    webhook = created.data;
    console.log('Attached internal process-pending webhook (env interpolation; secret not stored)');
  } else {
    await req('PATCH', `/operations/${webhook.id}`, {
      token,
      body: { options: webhookOptions, resolve: null, reject: null },
    });
    console.log('Updated internal process-pending webhook (env interpolation; secret not stored)');
  }
  await req('PATCH', `/flows/${flow.id}`, {
    token,
    body: { operation: webhook.id, status: 'active' },
  });
}

async function ensureHumanAdmin(token) {
  if (!NEW_ADMIN_EMAIL) {
    console.log('NEW_DIRECTUS_ADMIN_EMAIL unset — skip human Administrator create');
    return { created: false, existed: false };
  }
  const roles = await req('GET', '/roles?limit=-1', { token });
  const adminRole =
    (roles.data || []).find((r) => r.name === 'Administrator') ||
    (roles.data || []).find((r) => r.admin_access === true);
  if (!adminRole) throw new Error('Administrator role not found');

  const filter = encodeURIComponent(JSON.stringify({ email: { _eq: NEW_ADMIN_EMAIL } }));
  const existing = await req('GET', `/users?filter=${filter}&limit=1&fields=id,email,role,status`, { token });
  if (existing?.data?.[0]?.id) {
    await req('PATCH', `/users/${existing.data[0].id}`, {
      token,
      body: { role: adminRole.id, status: 'active' },
    });
    console.log(`Administrator user already exists: ${NEW_ADMIN_EMAIL} (password unchanged)`);
    return { created: false, existed: true };
  }
  if (!NEW_ADMIN_PASSWORD) {
    throw new Error('NEW_DIRECTUS_ADMIN_PASSWORD required to create Administrator user');
  }
  await req('POST', '/users', {
    token,
    body: {
      email: NEW_ADMIN_EMAIL,
      password: NEW_ADMIN_PASSWORD,
      role: adminRole.id,
      status: 'active',
      first_name: 'Hahanet',
      provider: 'default',
    },
  });
  console.log(`Created Administrator user: ${NEW_ADMIN_EMAIL} (password not printed)`);
  return { created: true, existed: false };
}

async function main() {
  console.log(`Bootstrapping saas ops collections against ${BASE}`);
  const token = await login();
  await ensureSaasCollections(token);
  await ensureOpsSyncIdentity(token);
  await ensureAdminPermissions(token);
  await ensureOpsFlow(token);
  const admin = await ensureHumanAdmin(token);
  console.log(`Human admin created=${admin.created} existed=${admin.existed}`);
  console.log('Done.');
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});

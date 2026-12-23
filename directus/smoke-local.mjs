#!/usr/bin/env node
/** Smoke: published revalidate vs draft skip; Editor CRUD vs deny schema. */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
function env(key) {
  const hit = readFileSync(join(root, '.env'), 'utf8')
    .split(/\r?\n/)
    .find((l) => l.startsWith(`${key}=`));
  return hit ? hit.slice(key.length + 1) : '';
}

const BASE = (process.env.DIRECTUS_URL || 'http://127.0.0.1:8055').replace(/\/$/, '');
const WEB = process.env.WEB_URL || 'http://127.0.0.1:8095';
const EMAIL = process.env.DIRECTUS_ADMIN_EMAIL || process.env.ADMIN_EMAIL || env('DIRECTUS_ADMIN_EMAIL');
const PASSWORD = process.env.DIRECTUS_ADMIN_PASSWORD || process.env.ADMIN_PASSWORD || env('DIRECTUS_ADMIN_PASSWORD');

async function req(method, path, { token, body, base = BASE } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${base}${path}`, {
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

async function main() {
  const login = await req('POST', '/auth/login', {
    body: { email: EMAIL, password: PASSWORD },
  });
  const admin = login.data.access_token;

  const flows = await req('GET', '/flows?limit=-1', { token: admin });
  const flow = flows.data.find((f) => f.name === 'CMS publish revalidate');
  const ops = await req(
    'GET',
    `/operations?filter=${encodeURIComponent(JSON.stringify({ flow: { _eq: flow.id } }))}&limit=-1`,
    { token: admin },
  );
  const entry = ops.data.find((o) => o.id === flow.operation);
  const next = ops.data.find((o) => o.id === entry.resolve);
  console.log(`flow_graph entry=${entry.key}/${entry.type} → ${next?.key}/${next?.type}`);

  const pages = await req(
    'GET',
    `/items/pages?filter=${encodeURIComponent(JSON.stringify({ slug: { _eq: 'home' } }))}&fields=id,slug,status&limit=1`,
    { token: admin },
  );
  const home = pages.data[0];
  const deep = await req(
    'GET',
    `/items/pages/${home.id}?fields=id,blocks.collection,blocks.item.id,blocks.item.translations.*`,
    { token: admin },
  );
  const hero = (deep.data.blocks || []).find((b) => b.collection === 'block_hero');
  const en = (hero.item.translations || []).find((t) => {
    const code = typeof t.languages_code === 'string' ? t.languages_code : t.languages_code?.code;
    return code === 'en';
  });
  const trId = en.id;
  const originalTitle = en.title;

  const stamp = Date.now().toString(36);
  const pubTitle = `PUB-${stamp}`;
  const draftTitle = `DRAFT-${stamp}`;
  const finalTitle = `FINAL-${stamp}`;

  await req('PATCH', `/items/block_hero_translations/${trId}`, {
    token: admin,
    body: { title: pubTitle },
  });
  await req('PATCH', `/items/pages/${home.id}`, { token: admin, body: { status: 'published' } });
  await new Promise((r) => setTimeout(r, 2500));
  let html = await (await fetch(`${WEB}/marketing?lang=en`, { cache: 'no-store' })).text();
  console.log(`after_publish_live=${html.includes(pubTitle)}`);

  await req('PATCH', `/items/block_hero_translations/${trId}`, {
    token: admin,
    body: { title: draftTitle },
  });
  await req('PATCH', `/items/pages/${home.id}`, { token: admin, body: { status: 'draft' } });
  await new Promise((r) => setTimeout(r, 2500));
  const draftRes = await fetch(`${WEB}/marketing?lang=en`, { cache: 'no-store' });
  html = await draftRes.text();
  console.log(
    `after_draft status=${draftRes.status} still_pub=${html.includes(pubTitle)} has_draft=${html.includes(draftTitle)}`,
  );

  await req('PATCH', `/items/block_hero_translations/${trId}`, {
    token: admin,
    body: { title: finalTitle },
  });
  await req('PATCH', `/items/pages/${home.id}`, { token: admin, body: { status: 'published' } });
  await new Promise((r) => setTimeout(r, 2500));
  html = await (await fetch(`${WEB}/marketing?lang=en`, { cache: 'no-store' })).text();
  console.log(`after_republish_final=${html.includes(finalTitle)}`);

  // restore
  await req('PATCH', `/items/block_hero_translations/${trId}`, {
    token: admin,
    body: { title: originalTitle || 'Send email that arrives' },
  });
  await req('PATCH', `/items/pages/${home.id}`, { token: admin, body: { status: 'published' } });

  // Editor role smoke: create temp user, static token, CRUD page, deny collections schema
  const roles = await req('GET', '/roles?limit=-1', { token: admin });
  const editorRole = roles.data.find((r) => r.name === 'Editor');
  const editorEmail = `editor-smoke-${stamp}@sendemail.ai`;
  const editorPass = randomBytes(12).toString('hex');
  const editorTok = randomBytes(24).toString('hex');
  const created = await req('POST', '/users', {
    token: admin,
    body: {
      email: editorEmail,
      password: editorPass,
      role: editorRole.id,
      status: 'active',
      token: editorTok,
      first_name: 'EditorSmoke',
      app_access: true,
    },
  });
  const editorUserId = created.data.id;

  try {
    const edPages = await req('GET', '/items/pages?fields=id,slug&limit=1', { token: editorTok });
    console.log(`editor_read_pages=${edPages.data?.length >= 0}`);

    const patch = await req('PATCH', `/items/pages/${home.id}`, {
      token: editorTok,
      body: { status: 'published' },
    });
    console.log(`editor_update_page=${Boolean(patch.data?.id || patch.data)}`);

    let schemaDenied = false;
    try {
      await req('GET', '/fields/pages', { token: editorTok });
    } catch (e) {
      schemaDenied = e.status === 403 || /permission|forbidden/i.test(String(e.message));
      console.log(`editor_fields_status=${e.status}`);
    }
    console.log(`editor_schema_denied=${schemaDenied}`);

    let tokensDenied = false;
    try {
      await req('GET', '/users?fields=id,token&limit=1', { token: editorTok });
      // may succeed listing self; try creating a token-like admin action
      await req('POST', '/permissions', {
        token: editorTok,
        body: { collection: 'pages', action: 'read', fields: ['*'] },
      });
    } catch (e) {
      tokensDenied = e.status === 403 || e.status === 400 || /permission|forbidden/i.test(String(e.message));
      console.log(`editor_perm_create_status=${e.status}`);
    }
    console.log(`editor_adminish_denied=${tokensDenied}`);

    let editorCurrenciesDenied = false;
    try {
      await req('GET', '/items/supported_currencies?limit=1', { token: editorTok });
    } catch (e) {
      editorCurrenciesDenied = e.status === 403;
    }
    console.log(`editor_currencies_denied=${editorCurrenciesDenied}`);

    let editorOpsDenied = false;
    try {
      await req('GET', '/items/ops_settings', { token: editorTok });
    } catch (e) {
      editorOpsDenied = e.status === 403;
    }
    console.log(`editor_ops_settings_denied=${editorOpsDenied}`);
  } finally {
    await req('DELETE', `/users/${editorUserId}`, { token: admin }).catch(() => {});
    console.log('editor_smoke_user_deleted');
  }

  const readTok = env('DIRECTUS_READ_TOKEN');
  if (readTok) {
    const pubCur = await req('GET', '/items/supported_currencies?limit=-1&fields=currency_code,symbol,is_active', { token: readTok });
    console.log(`public_reader_currencies=${Array.isArray(pubCur.data) ? pubCur.data.length : 0}`);
    let publicOpsDenied = false;
    try {
      await req('GET', '/items/ops_settings', { token: readTok });
    } catch (e) {
      publicOpsDenied = e.status === 403;
    }
    console.log(`public_reader_ops_settings_denied=${publicOpsDenied}`);
  } else {
    console.log('public_reader_skipped=missing_DIRECTUS_READ_TOKEN');
  }
}

main().catch((e) => {
  console.error(e.message || e);
  process.exit(1);
});

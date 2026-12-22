#!/usr/bin/env node
/**
 * Regenerate web/src/lib/cms/directus-schema.d.ts when Directus is reachable.
 * Prefer directus-sdk-typegen if installed and DIRECTUS_URL + admin token are set.
 * Otherwise keeps the hand-maintained d.ts and exits 0 with instructions.
 */
import { existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'src/lib/cms/directus-schema.d.ts');

if (!existsSync(out)) {
  console.error('Missing directus-schema.d.ts — restore from git before continuing.');
  process.exit(1);
}

const url = process.env.DIRECTUS_URL;
const token = process.env.DIRECTUS_ADMIN_TOKEN || process.env.DIRECTUS_PREVIEW_TOKEN;

if (url && token) {
  const bin = join(root, 'node_modules/.bin/directus-sdk-typegen');
  if (existsSync(bin) || existsSync(`${bin}.cmd`)) {
    const result = spawnSync(
      process.platform === 'win32' ? `${bin}.cmd` : bin,
      ['-o', out, '-u', url, '-t', token],
      { stdio: 'inherit', shell: process.platform === 'win32' },
    );
    process.exit(result.status ?? 1);
  }
}

console.log('cms:types — using hand-maintained', out);
console.log('To regenerate from a live Directus: set DIRECTUS_URL + DIRECTUS_ADMIN_TOKEN, npm i -D directus-sdk-typegen, re-run npm run cms:types');
process.exit(0);

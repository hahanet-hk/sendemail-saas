import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

test('channel_dispatcher source never hardcodes sendemail-secret fallback', () => {
  const dir = dirname(fileURLToPath(import.meta.url));
  const src = readFileSync(join(dir, 'channel_dispatcher.js'), 'utf8');
  assert.equal(src.includes('sendemail-secret'), false);
  assert.ok(src.includes('CHANNEL_CREDENTIALS_KEY'));
  assert.ok(src.includes('SETTINGS_MASTER_KEY'));
});

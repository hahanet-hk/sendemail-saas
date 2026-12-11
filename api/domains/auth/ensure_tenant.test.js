import test from 'node:test';
import assert from 'node:assert/strict';
import {
  uniqueWorkspaceEmail,
  ensureTenant,
} from './ensure_tenant.js';
import {
  DEFAULT_MONTHLY_QUOTA,
  DEFAULT_CREDIT_BALANCE,
  UNVERIFIED_MONTHLY_QUOTA,
  UNVERIFIED_CREDIT_BALANCE,
  VERIFIED_UNLOCK_QUOTA,
  VERIFIED_UNLOCK_CREDITS,
} from './constants.js';

test('constants: single source values', () => {
  assert.equal(DEFAULT_MONTHLY_QUOTA, 1000);
  assert.equal(DEFAULT_CREDIT_BALANCE, 1000);
  assert.equal(UNVERIFIED_MONTHLY_QUOTA, 50);
  assert.equal(UNVERIFIED_CREDIT_BALANCE, 50);
  assert.equal(VERIFIED_UNLOCK_QUOTA, 1000);
  assert.equal(VERIFIED_UNLOCK_CREDITS, 1000);
});

test('uniqueWorkspaceEmail: plus-addressing with user id', () => {
  assert.equal(uniqueWorkspaceEmail('alice@example.com', 42), 'alice+u42@example.com');
  assert.equal(uniqueWorkspaceEmail('Alice@Example.COM', 7), 'alice+u7@example.com');
});

test('uniqueWorkspaceEmail: respects varchar(190)', () => {
  const local = 'a'.repeat(180);
  const email = `${local}@ex.com`;
  const out = uniqueWorkspaceEmail(email, 999);
  assert.ok(out.length <= 190);
  assert.ok(out.endsWith('@ex.com'));
  assert.ok(out.includes('+u999'));
});

function mockDb(handlers) {
  const log = [];
  const db = {
    log,
    async query(sql, params = []) {
      log.push({ sql: String(sql).replace(/\s+/g, ' ').trim(), params });
      for (const h of handlers) {
        if (h.match(sql)) return h.reply(sql, params, log);
      }
      throw new Error(`Unexpected query: ${sql}`);
    },
  };
  return db;
}

test('ensureTenant: returns owned tenant; never UPDATE owner by email', async () => {
  const owned = { id: 5, owner_user_id: 9, email: 'me@ex.com', name: "Me's Workspace" };
  const db = mockDb([
    {
      match: (sql) => sql.includes('owner_user_id'),
      reply: async () => [[owned]],
    },
  ]);
  const t = await ensureTenant(db, { id: 9, email: 'me@ex.com' }, { externalTxn: true });
  assert.equal(t.id, 5);
  assert.equal(db.log.length, 1);
  assert.ok(!db.log.some((e) => /UPDATE\s+sendemail_saas\.tenants\s+SET\s+owner_user_id/i.test(e.sql)));
});

test('ensureTenant: email collision creates new tenant with plus-address; no owner steal', async () => {
  const user = { id: 77, email: 'shared@ex.com', full_name: 'Bob' };
  let phase = 0;
  const db = mockDb([
    {
      match: (sql) => sql.includes('WHERE owner_user_id'),
      reply: async () => {
        phase += 1;
        return [[]];
      },
    },
    {
      match: (sql) => sql.includes('FROM sendemail_saas.tenants WHERE email'),
      reply: async () => [[{ id: 1 }]], // email already taken by someone else
    },
    {
      match: (sql) => sql.includes('INSERT INTO sendemail_saas.tenants'),
      reply: async (_sql, params) => {
        assert.equal(params[0], 77);
        assert.equal(params[2], 'shared+u77@ex.com');
        assert.equal(params[4], DEFAULT_CREDIT_BALANCE);
        assert.equal(params[5], DEFAULT_MONTHLY_QUOTA);
        return [{ insertId: 99 }];
      },
    },
    {
      match: (sql) => sql.includes('INSERT INTO sendemail_saas.api_keys'),
      reply: async (_sql, params) => {
        assert.equal(params[0], 99);
        return [{ insertId: 1 }];
      },
    },
    {
      match: (sql) => sql.includes('SELECT * FROM sendemail_saas.tenants WHERE id'),
      reply: async () => [[{ id: 99, owner_user_id: 77, email: 'shared+u77@ex.com' }]],
    },
  ]);

  const t = await ensureTenant(db, user, { externalTxn: true });
  assert.equal(t.id, 99);
  assert.equal(t.email, 'shared+u77@ex.com');
  assert.ok(!db.log.some((e) => /UPDATE\s+sendemail_saas\.tenants\s+SET\s+owner_user_id/i.test(e.sql)));
  assert.ok(db.log.some((e) => e.sql.includes('INSERT INTO sendemail_saas.tenants')));
  assert.ok(db.log.some((e) => e.sql.includes('INSERT INTO sendemail_saas.api_keys')));
});

test('ensureTenant: free email inserts with preferred address', async () => {
  const user = { id: 3, email: 'new@ex.com', full_name: null };
  const db = mockDb([
    {
      match: (sql) => sql.includes('WHERE owner_user_id'),
      reply: async () => [[]],
    },
    {
      match: (sql) => sql.includes('FROM sendemail_saas.tenants WHERE email'),
      reply: async () => [[]],
    },
    {
      match: (sql) => sql.includes('INSERT INTO sendemail_saas.tenants'),
      reply: async (_sql, params) => {
        assert.equal(params[2], 'new@ex.com');
        return [{ insertId: 11 }];
      },
    },
    {
      match: (sql) => sql.includes('INSERT INTO sendemail_saas.api_keys'),
      reply: async () => [{ insertId: 2 }],
    },
    {
      match: (sql) => sql.includes('SELECT * FROM sendemail_saas.tenants WHERE id'),
      reply: async () => [[{ id: 11, owner_user_id: 3, email: 'new@ex.com' }]],
    },
  ]);
  const t = await ensureTenant(db, user, { externalTxn: true });
  assert.equal(t.id, 11);
});

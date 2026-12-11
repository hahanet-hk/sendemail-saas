import test from 'node:test';
import assert from 'node:assert/strict';
import { getCycleKey, runMonthlyQuotaReset } from './quota_scheduler.js';

test('getCycleKey uses UTC year-month', () => {
  assert.equal(getCycleKey(new Date(Date.UTC(2026, 2, 15))), '2026-03');
  assert.equal(getCycleKey(new Date(Date.UTC(2025, 11, 1))), '2025-12');
});

function mockPool(handler) {
  const conn = {
    beginTransaction: async () => handler('begin'),
    query: async (...args) => handler('query', ...args),
    commit: async () => handler('commit'),
    rollback: async () => handler('rollback'),
    release: () => handler('release')
  };
  return {
    query: async (...args) => handler('poolQuery', ...args),
    getConnection: async () => conn
  };
}

test('runMonthlyQuotaReset skips when INSERT IGNORE affects 0 rows (same txn rollback)', async () => {
  const events = [];
  const pool = mockPool(async (op, sql) => {
    events.push(op === 'query' ? `query:${String(sql).slice(0, 40)}` : op);
    if (op === 'poolQuery') return undefined; // ensureQuotaAuditTable
    if (op === 'query' && String(sql).startsWith('INSERT IGNORE')) {
      return [{ affectedRows: 0 }];
    }
    return [[]];
  });

  const result = await runMonthlyQuotaReset(pool, '2026-03');
  assert.equal(result.skipped, true);
  assert.equal(result.reason, 'ALREADY_EXECUTED');
  assert.ok(events.includes('begin'));
  assert.ok(events.includes('rollback'));
  assert.ok(!events.includes('commit'));
  assert.ok(events.includes('release'));
});

test('runMonthlyQuotaReset commits after clear + log update', async () => {
  const events = [];
  const pool = mockPool(async (op, sql) => {
    const s = String(sql || '');
    events.push(op === 'query' ? `query:${s.slice(0, 48)}` : op);
    if (op === 'poolQuery') return undefined;
    if (op === 'query' && s.startsWith('INSERT IGNORE')) return [{ affectedRows: 1 }];
    if (op === 'query' && s.startsWith('SELECT id, email')) {
      return [[{ id: 1, email: 'a@b.com', monthly_quota: 100, used_quota: 7 }]];
    }
    return [{ affectedRows: 1 }];
  });

  const result = await runMonthlyQuotaReset(pool, '2026-03');
  assert.equal(result.skipped, false);
  assert.equal(result.tenants_reset_count, 1);
  assert.equal(result.total_quota_cleared, 7);
  assert.ok(events.includes('begin'));
  assert.ok(events.includes('commit'));
  assert.ok(!events.includes('rollback'));
  assert.ok(events.includes('release'));
});

test('runMonthlyQuotaReset rolls back lock when clear fails', async () => {
  const events = [];
  const pool = mockPool(async (op, sql) => {
    const s = String(sql || '');
    events.push(op === 'query' ? `query:${s.slice(0, 48)}` : op);
    if (op === 'poolQuery') return undefined;
    if (op === 'query' && s.startsWith('INSERT IGNORE')) return [{ affectedRows: 1 }];
    if (op === 'query' && s.startsWith('SELECT id, email')) {
      return [[{ id: 1, email: 'a@b.com', monthly_quota: 100, used_quota: 3 }]];
    }
    if (op === 'query' && s.startsWith('UPDATE tenants SET used_quota = 0')) {
      throw new Error('clear failed');
    }
    return [{ affectedRows: 1 }];
  });

  await assert.rejects(() => runMonthlyQuotaReset(pool, '2026-03'), /clear failed/);
  assert.ok(events.includes('begin'));
  assert.ok(events.includes('rollback'));
  assert.ok(!events.includes('commit'));
  assert.ok(events.includes('release'));
});

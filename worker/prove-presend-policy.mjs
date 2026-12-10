/**
 * Smoke / prove: pre-send checkemail policy (item 3).
 * Mirrors worker.js mapVerdict + shouldSendAfterVerify + verify retry loop.
 * Does not touch production checkemail containers or send mail.
 *
 * Usage:
 *   node prove-presend-policy.mjs
 *   CHECKEMAIL_PROBE_URL=https://checkemail.ai/api/v1/verify node prove-presend-policy.mjs
 */

const CHECKEMAIL_ATTEMPTS = 3;
const CHECKEMAIL_RETRY_MS = 500;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function mapVerdict(v) {
  const s = String(v || '').toUpperCase();
  if (s === 'ALLOW' || s === 'SAFE' || s === 'VALID') return 'allow';
  if (s === 'BLOCK' || s === 'INVALID' || s === 'DISPOSABLE') return 'block';
  return 'review';
}

/** Policy: campaign drops review; transactional keeps review. BLOCK never sends. */
function shouldSendAfterVerify(mapped, mode) {
  if (mapped === 'allow') return true;
  if (mapped === 'block') return false;
  return mode === 'transactional';
}

/** Same retry semantics as worker.js verifyEmailInternal, URL injectable for dead-URL proof. */
async function verifyEmailInternalAt(url, email, { attempts = CHECKEMAIL_ATTEMPTS, retryMs = CHECKEMAIL_RETRY_MS } = {}) {
  let lastErr;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const headers = {
        'Content-Type': 'application/json',
        'X-Internal-Service': 'sendemail-worker',
      };
      const res = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify({ email }),
      });
      if (!res.ok) throw new Error(`checkemail HTTP ${res.status}`);
      const data = await res.json();
      const verdict = String(data?.verdict || '').toUpperCase();
      const reason = String(data?.reason || '').toUpperCase();
      if (verdict === 'UNKNOWN' && reason === 'LOOKUP_FAILED') {
        throw new Error('checkemail LOOKUP_FAILED');
      }
      return data;
    } catch (err) {
      lastErr = err;
      if (attempt < attempts) await sleep(retryMs * attempt);
    }
  }
  throw lastErr || new Error('checkemail unavailable');
}

function assert(cond, msg) {
  if (!cond) throw new Error(`ASSERT: ${msg}`);
}

function redactEmail(email) {
  const s = String(email || '');
  const at = s.indexOf('@');
  if (at <= 0) return '[redacted]';
  return `***@${s.slice(at + 1)}`;
}

function provePolicyMatrix() {
  const cases = [
    { mapped: 'review', mode: 'campaign', expect: false },
    { mapped: 'review', mode: 'transactional', expect: true },
    { mapped: 'block', mode: 'campaign', expect: false },
    { mapped: 'block', mode: 'transactional', expect: false },
    { mapped: 'allow', mode: 'campaign', expect: true },
    { mapped: 'allow', mode: 'transactional', expect: true },
  ];
  // UNSUPPORTED_ADDRESS is mapped to block before shouldSendAfterVerify in worker.
  assert(mapVerdict('UNKNOWN') === 'review', 'UNKNOWN maps to review before UNSUPPORTED override');
  assert(mapVerdict('REVIEW') === 'review', 'REVIEW maps to review');
  assert(mapVerdict('BLOCK') === 'block', 'BLOCK maps to block');
  assert(mapVerdict('ALLOW') === 'allow', 'ALLOW maps to allow');
  assert(mapVerdict('DISPOSABLE') === 'block', 'DISPOSABLE maps to block');

  // Mirror dispatchWorker: UNKNOWN + UNSUPPORTED_ADDRESS forced to block before send decision.
  for (const mode of ['campaign', 'transactional']) {
    let mapped = mapVerdict('UNKNOWN');
    const reason = 'UNSUPPORTED_ADDRESS';
    if (reason === 'UNSUPPORTED_ADDRESS') mapped = 'block';
    assert(shouldSendAfterVerify(mapped, mode) === false, `UNSUPPORTED_ADDRESS must never send (${mode})`);
    console.log(`PASS unsupported+${mode} => false`);
  }

  for (const c of cases) {
    const got = shouldSendAfterVerify(c.mapped, c.mode);
    assert(got === c.expect, `${c.mapped}+${c.mode} => ${got}, want ${c.expect}`);
    console.log(`PASS policy ${c.mapped}+${c.mode} => ${got}`);
  }
  console.log('PASS policy matrix (6 cases + mapVerdict checks)');
}

async function proveDeadUrlRetry() {
  const deadUrl = process.env.DEAD_CHECKEMAIL_URL || 'http://127.0.0.1:9/api/v1/verify';
  const t0 = Date.now();
  let threw = null;
  try {
    await verifyEmailInternalAt(deadUrl, 'user@example.com');
  } catch (err) {
    threw = err;
  }
  const elapsed = Date.now() - t0;
  assert(threw, 'dead URL must throw after retries');
  // retries: sleep 500*1 + 500*2 = 1500ms minimum between 3 attempts
  assert(elapsed >= 1400, `expected >=~1500ms for 3 attempts with backoff, got ${elapsed}ms`);
  console.log(`PASS dead-URL retry: threw=${threw.message || threw}; elapsed_ms=${elapsed}`);
}

/** Local mock: always returns LOOKUP_FAILED — must retry then throw (no fail-open). */
async function proveLookupFailedRetry() {
  const { createServer } = await import('node:http');
  let hits = 0;
  const server = createServer((req, res) => {
    hits += 1;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ verdict: 'UNKNOWN', reason: 'LOOKUP_FAILED' }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const url = `http://127.0.0.1:${port}/api/v1/verify`;
  const t0 = Date.now();
  let threw = null;
  try {
    await verifyEmailInternalAt(url, 'user@example.com');
  } catch (err) {
    threw = err;
  }
  server.close();
  const elapsed = Date.now() - t0;
  assert(threw, 'LOOKUP_FAILED must throw after retries');
  assert(String(threw.message || threw).includes('LOOKUP_FAILED'), `expected LOOKUP_FAILED error, got ${threw}`);
  assert(hits === CHECKEMAIL_ATTEMPTS, `expected ${CHECKEMAIL_ATTEMPTS} hits, got ${hits}`);
  assert(elapsed >= 1400, `LOOKUP_FAILED backoff too short: ${elapsed}ms`);
  console.log(`PASS LOOKUP_FAILED retry: hits=${hits}; threw=${threw.message}; elapsed_ms=${elapsed}`);
}

async function probeLiveVerdicts() {
  const candidates = [
    process.env.CHECKEMAIL_PROBE_URL,
    'http://127.0.0.1:3001/api/v1/verify',
    'http://host.docker.internal:3001/api/v1/verify',
    'https://checkemail.ai/api/v1/verify',
  ].filter(Boolean);

  // Documented / fixture-ish domains from checkemail PHASE_PLAN (few probes only).
  const emails = [
    'user@example.com',
    'user@mailinator.com',
    'user@spamgourmet.com',
    'user@yahooo.com',
  ];

  const results = [];
  let workingBase = null;

  for (const url of [...new Set(candidates)]) {
    try {
      const data = await verifyEmailInternalAt(url, emails[0], { attempts: 1, retryMs: 0 });
      workingBase = url;
      results.push({ url, email: emails[0], ok: true, data });
      console.log(`PROBE ok base=${url} ${redactEmail(emails[0])} verdict=${data?.verdict} reason=${data?.reason || 'null'}`);
      break;
    } catch (err) {
      console.log(`PROBE base fail ${url}: ${err.message || err}`);
    }
  }

  if (!workingBase) {
    console.log('GAP: no live checkemail probe URL returned a successful verify');
    return { ok: false, results };
  }

  for (const email of emails.slice(1)) {
    try {
      const data = await verifyEmailInternalAt(workingBase, email, { attempts: 2, retryMs: 200 });
      results.push({ url: workingBase, email, ok: true, data });
      console.log(
        `PROBE ${redactEmail(email)} verdict=${data?.verdict} reason=${data?.reason || 'null'} stage=${data?.source_stage || 'null'} score=${data?.risk_score ?? 'null'}`,
      );
    } catch (err) {
      results.push({ url: workingBase, email, ok: false, error: String(err.message || err) });
      console.log(`PROBE ${redactEmail(email)} FAIL: ${err.message || err}`);
    }
  }

  const byVerdict = {};
  for (const r of results) {
    if (!r.ok) continue;
    const v = String(r.data?.verdict || 'UNKNOWN').toUpperCase();
    byVerdict[v] = byVerdict[v] || [];
    byVerdict[v].push(redactEmail(r.email));
  }
  console.log('PROBE summary by verdict:', JSON.stringify(byVerdict));
  return { ok: true, base: workingBase, results, byVerdict };
}

async function main() {
  console.log('=== prove-presend-policy: policy matrix ===');
  provePolicyMatrix();

  console.log('=== prove-presend-policy: dead-URL retry ===');
  await proveDeadUrlRetry();

  console.log('=== prove-presend-policy: LOOKUP_FAILED retry ===');
  await proveLookupFailedRetry();

  console.log('=== prove-presend-policy: live probe (optional / best-effort) ===');
  const probe = await probeLiveVerdicts();

  console.log('=== SUMMARY ===');
  console.log(JSON.stringify({
    policy_matrix: 'PASS',
    dead_url_retry: 'PASS',
    lookup_failed_retry: 'PASS',
    live_probe: probe.ok ? 'PASS' : 'GAP',
    probe_base: probe.base || null,
    by_verdict: probe.byVerdict || null,
  }));
}

main().catch((err) => {
  console.error('FAIL', err);
  process.exit(1);
});

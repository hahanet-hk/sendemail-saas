import assert from "node:assert/strict";

const TIMEOUT = 5000;

function resetDns(dnsState) {
  dnsState.calls.length = 0;
  dnsState.lookup = async () => {
    throw new Error("unexpected dns.lookup");
  };
}

function withHttpAllow(fn) {
  return async () => {
    const prev = process.env.SSRF_ALLOW_HTTP;
    process.env.SSRF_ALLOW_HTTP = "1";
    try {
      await fn();
    } finally {
      if (prev === undefined) delete process.env.SSRF_ALLOW_HTTP;
      else process.env.SSRF_ALLOW_HTTP = prev;
    }
  };
}

async function expectBlocked(validateSafeWebhookUrl, dnsState, rawUrl, error) {
  resetDns(dnsState);
  assert.deepEqual(await validateSafeWebhookUrl(rawUrl), { ok: false, error });
  assert.deepEqual(dnsState.calls, []);
}

async function expectAllowed(validateSafeWebhookUrl, dnsState, rawUrl, resolvedAddresses) {
  resetDns(dnsState);
  assert.deepEqual(await validateSafeWebhookUrl(rawUrl), {
    ok: true,
    url: new URL(rawUrl).toString(),
    resolvedAddresses
  });
  assert.deepEqual(dnsState.calls, []);
}

export async function runSsrfGuardTests(t, guardHref) {
  const dnsState = {
    calls: [],
    lookup: async () => {
      throw new Error("unexpected dns.lookup");
    }
  };
  const lookup = (host, options) => {
    dnsState.calls.push({ host, options });
    return dnsState.lookup(host, options);
  };

  // Must be installed before the guard module is imported, so hostname checks never call the real resolver.
  // Node 22 applies defaultExport and namedExports. The exports option is ignored on this line.
  t.mock.module("node:dns/promises", {
    cache: true,
    defaultExport: { lookup },
    namedExports: { lookup }
  });

  const { validateSafeWebhookUrl, isPrivateIp, pinnedFetch } = await import(guardHref);

  await t.test("allows public literal IPs over https by default", { timeout: TIMEOUT }, async () => {
    await expectAllowed(validateSafeWebhookUrl, dnsState, "https://1.1.1.1/hook", ["1.1.1.1"]);
  });

  await t.test(
    "blocks http by default; allows when SSRF_ALLOW_HTTP=1",
    { timeout: TIMEOUT },
    async () => {
      const prev = process.env.SSRF_ALLOW_HTTP;
      delete process.env.SSRF_ALLOW_HTTP;
      try {
        await expectBlocked(validateSafeWebhookUrl, dnsState, "http://8.8.8.8/hook", "UNSUPPORTED_URL_SCHEME");
      } finally {
        if (prev === undefined) delete process.env.SSRF_ALLOW_HTTP;
        else process.env.SSRF_ALLOW_HTTP = prev;
      }

      await withHttpAllow(async () => {
        await expectAllowed(validateSafeWebhookUrl, dnsState, "http://8.8.8.8/hook", ["8.8.8.8"]);
      })();
    }
  );

  await t.test("blocks literal private and loopback IPs", { timeout: TIMEOUT }, async () => {
    const urls = [
      "https://127.0.0.1/hook",
      "https://10.1.2.3/hook",
      "https://172.16.5.5/hook",
      "https://192.168.1.20/hook",
      "https://169.254.169.254/latest",
      "https://0.0.0.0/hook"
    ];
    for (const rawUrl of urls) {
      await expectBlocked(validateSafeWebhookUrl, dnsState, rawUrl, "SSRF_BLOCKED_PRIVATE_IP");
    }
  });

  await t.test("blocks IPv6 loopback, ULA, and bracketed hosts", { timeout: TIMEOUT }, async () => {
    assert.equal(isPrivateIp("::1"), true);
    assert.equal(isPrivateIp("[::1]"), true);
    assert.equal(isPrivateIp("[fc00::1]"), true);
    assert.equal(isPrivateIp("[fe80::1]"), true);
    assert.equal(isPrivateIp("2001:db8::1"), true);
    assert.equal(isPrivateIp("ff02::1"), true);
    assert.equal(isPrivateIp("2606:4700:4700::1111"), false);

    await expectBlocked(validateSafeWebhookUrl, dnsState, "https://[::1]/hook", "SSRF_BLOCKED_PRIVATE_IP");
    await expectBlocked(validateSafeWebhookUrl, dnsState, "https://[fc00::1]/hook", "SSRF_BLOCKED_PRIVATE_IP");
    await expectBlocked(validateSafeWebhookUrl, dnsState, "https://[fe80::1]/hook", "SSRF_BLOCKED_PRIVATE_IP");
  });

  await t.test("rejects unsupported schemes and invalid URLs", { timeout: TIMEOUT }, async () => {
    await expectBlocked(validateSafeWebhookUrl, dnsState, "ftp://1.1.1.1/hook", "UNSUPPORTED_URL_SCHEME");
    await expectBlocked(validateSafeWebhookUrl, dnsState, "not a url", "INVALID_WEBHOOK_URL");
  });

  await t.test("rejects credentials without resolving the host", { timeout: TIMEOUT }, async () => {
    await expectBlocked(
      validateSafeWebhookUrl,
      dnsState,
      "https://user:pass@1.1.1.1/hook",
      "CREDENTIALS_IN_URL_FORBIDDEN"
    );
    await expectBlocked(
      validateSafeWebhookUrl,
      dnsState,
      "https://user:pass@hooks.example/hook",
      "CREDENTIALS_IN_URL_FORBIDDEN"
    );
  });

  await t.test("rejects localhost and internal hostnames without DNS", { timeout: TIMEOUT }, async () => {
    const urls = [
      "https://localhost/hook",
      "https://foo.localhost/hook",
      "https://printer.local/hook",
      "https://db.internal/hook"
    ];
    for (const rawUrl of urls) {
      await expectBlocked(validateSafeWebhookUrl, dnsState, rawUrl, "SSRF_BLOCKED_INTERNAL_HOST");
    }
  });

  await t.test("allows a hostname that resolves only to public addresses", { timeout: TIMEOUT }, async () => {
    resetDns(dnsState);
    dnsState.lookup = async () => [{ address: "1.1.1.1", family: 4 }];
    const rawUrl = "https://hooks.example/callback";
    assert.deepEqual(await validateSafeWebhookUrl(rawUrl), {
      ok: true,
      url: new URL(rawUrl).toString(),
      resolvedAddresses: ["1.1.1.1"]
    });
    assert.deepEqual(dnsState.calls, [
      { host: "hooks.example", options: { all: true, verbatim: true } }
    ]);
  });

  await t.test("pinnedFetch returns ok, url, and resolvedAddresses", { timeout: TIMEOUT }, async () => {
    resetDns(dnsState);
    dnsState.lookup = async () => [
      { address: "1.1.1.1", family: 4 },
      { address: "2606:4700:4700::1111", family: 6 }
    ];
    const rawUrl = "https://hooks.example/callback";
    assert.deepEqual(await pinnedFetch(rawUrl), {
      ok: true,
      url: new URL(rawUrl).toString(),
      resolvedAddresses: ["1.1.1.1", "2606:4700:4700::1111"]
    });
  });

  await t.test("blocks a hostname when any resolved address is private", { timeout: TIMEOUT }, async () => {
    resetDns(dnsState);
    dnsState.lookup = async () => [
      { address: "1.1.1.1", family: 4 },
      { address: "10.0.0.5", family: 4 }
    ];
    assert.deepEqual(await validateSafeWebhookUrl("https://hooks.example/callback"), {
      ok: false,
      error: "SSRF_BLOCKED_PRIVATE_NETWORK"
    });
    assert.equal(dnsState.calls.length, 1);
  });

  await t.test("rejects a hostname with no DNS records", { timeout: TIMEOUT }, async () => {
    resetDns(dnsState);
    dnsState.lookup = async () => [];
    assert.deepEqual(await validateSafeWebhookUrl("https://hooks.example/callback"), {
      ok: false,
      error: "WEBHOOK_HOST_UNRESOLVABLE"
    });
    assert.equal(dnsState.calls.length, 1);
  });

  await t.test("rejects a hostname when DNS lookup fails", { timeout: TIMEOUT }, async () => {
    resetDns(dnsState);
    dnsState.lookup = async () => {
      throw new Error("ENOTFOUND");
    };
    assert.deepEqual(await validateSafeWebhookUrl("https://hooks.example/callback"), {
      ok: false,
      error: "WEBHOOK_HOST_DNS_FAILED"
    });
    assert.equal(dnsState.calls.length, 1);
  });
}

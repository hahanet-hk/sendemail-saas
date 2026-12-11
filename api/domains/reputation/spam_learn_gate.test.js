import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { registerSpamRoutes } from "../../routes_spam.js";

function mockAuth(user) {
  return (req, _res, next) => {
    req.user = user;
    req.tenant = { id: 1, email: user?.email || "tenant@example.com", name: "T" };
    next();
  };
}

async function postSpamLearn(app, body) {
  const server = app.listen(0);
  const { port } = server.address();
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/v1/tools/spam-learn`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    });
    const json = await res.json().catch(() => ({}));
    return { status: res.status, json };
  } finally {
    await new Promise((r) => server.close(r));
  }
}

test("spam-learn: regular tenant → 403 SUPERADMIN_REQUIRED", async () => {
  const prev = process.env.SUPERADMIN_EMAILS;
  process.env.SUPERADMIN_EMAILS = "admin@sendemail.ai";
  try {
    const app = express();
    app.use(express.json());
    registerSpamRoutes(app, {}, mockAuth({ id: 2, email: "user@example.com" }));
    const { status, json } = await postSpamLearn(app, { type: "spam", subject: "x", text: "y" });
    assert.equal(status, 403);
    assert.equal(json.error, "SUPERADMIN_REQUIRED");
  } finally {
    if (prev === undefined) delete process.env.SUPERADMIN_EMAILS;
    else process.env.SUPERADMIN_EMAILS = prev;
  }
});

test("spam-learn: SuperAdmin passes gate (Rspamd may 502)", async () => {
  const prev = process.env.SUPERADMIN_EMAILS;
  process.env.SUPERADMIN_EMAILS = "admin@sendemail.ai";
  process.env.RSPAMD_INTERNAL_URL = "http://127.0.0.1:1"; // force connection failure
  try {
    const app = express();
    app.use(express.json());
    registerSpamRoutes(app, {}, mockAuth({ id: 1, email: "admin@sendemail.ai" }));
    const { status, json } = await postSpamLearn(app, { type: "ham", subject: "ok", text: "body" });
    // Gate passed; Rspamd unavailable → 502 (not 403)
    assert.notEqual(status, 403);
    assert.ok(status === 502 || status === 200);
    if (status === 502) assert.equal(json.error, "RSPAMD_UNAVAILABLE");
  } finally {
    if (prev === undefined) delete process.env.SUPERADMIN_EMAILS;
    else process.env.SUPERADMIN_EMAILS = prev;
  }
});

import test from "node:test";
import assert from "node:assert/strict";
import { allowedGoogleEmail } from "../src/lib/hosted-access";
import { decodeHostedSnapshot, snapshotRoles } from "../src/lib/hosted-snapshot";

test("hosted allowlist is exact and case insensitive without widening aliases", () => {
  const before = process.env.AUTH_ALLOWED_EMAILS;
  try {
    process.env.AUTH_ALLOWED_EMAILS = " Owner@EXAMPLE.COM , friend@example.com ";
    assert.equal(allowedGoogleEmail("owner@example.com"), true);
    assert.equal(allowedGoogleEmail("owner+friend@example.com"), false);
    assert.equal(allowedGoogleEmail("owner@example.com.invalid"), false);
    assert.equal(allowedGoogleEmail(undefined), false);
  } finally {
    if (before === undefined) delete process.env.AUTH_ALLOWED_EMAILS;
    else process.env.AUTH_ALLOWED_EMAILS = before;
  }
});

test("hosted storage accepts only six roles and aggregate metrics, dropping nested private fields", () => {
  const snapshot = {
    schema: 1, at: new Date().toISOString(), email: "other@example.com",
    roles: snapshotRoles.map(role => ({ role, samples: 15, waitMinutes: 4, needsAttention: 1,
      hourly: Array.from({ length: 24 }, () => ({ requests: 1, replies: 1, body: "private data" })) })),
  };
  const clean = decodeHostedSnapshot(snapshot);
  assert.equal(clean?.roles.length, 6);
  assert.deepEqual(clean?.roles[0].hourly[0], { requests: 1, replies: 1 });
  assert.equal(Object.hasOwn(clean!, "email"), false);
  assert.equal(decodeHostedSnapshot({ ...snapshot, roles: [...snapshot.roles.slice(0,-1), snapshot.roles[0]] }), undefined);
  assert.equal(decodeHostedSnapshot({ ...snapshot, at: new Date(Date.now() + 600_000).toISOString() }), undefined);
});

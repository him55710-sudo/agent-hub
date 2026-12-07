import assert from "node:assert/strict";
import test from "node:test";
import { encode, type JWT } from "next-auth/jwt";
import { NextRequest } from "next/server";
import { middleware } from "../src/middleware";

// Regression: NEW-USER-001 — Studio sessions and runners hit the private Hub gate.
// Found by /qa on 2026-11-30.
// Report: artifacts/new-user-audit-20261130/report.md
test("Studio accepts its own Google identity and runners without opening the private Hub", async t => {
  const settings = {
    AUTOSS_STUDIO_ONLY: "1", NEXTAUTH_URL: "http://localhost:39264",
    NEXTAUTH_SECRET: "isolated-studio-test-secret-longer-than-32-characters",
    GOOGLE_CLIENT_ID: "fixture-google-client", GOOGLE_CLIENT_SECRET: "fixture-google-secret",
    AUTH_ALLOWED_EMAILS: "private-owner@example.test",
  };
  const before = Object.fromEntries(Object.keys(settings).map(key => [key, process.env[key]]));
  Object.assign(process.env, settings);
  const request = async (path: string, identity?: JWT, method = "GET") => {
    const cookie = identity ? await encode({ secret: settings.NEXTAUTH_SECRET, token: identity }) : undefined;
    return new NextRequest(settings.NEXTAUTH_URL + path, {
      method, headers: { host: new URL(settings.NEXTAUTH_URL).host, ...(cookie ? { cookie: "next-auth.session-token=" + cookie } : {}) },
    });
  };
  const newcomer = { email: "new-person@example.test", autossStudio: "google-user-new" };
  try {
    await t.test("a new Google user reaches their Studio workspace", async () => {
      const response = await middleware(await request("/studio", newcomer));
      assert.equal(response.headers.get("x-middleware-next"), "1");
    });
    await t.test("the post-login root points to Studio", async () => {
      const response = await middleware(await request("/", newcomer));
      assert.equal(new URL(response.headers.get("location")!).pathname, "/studio");
    });
    await t.test("the signed-in Studio API is handled locally instead of the PC proxy", async () => {
      const response = await middleware(await request("/api/studio", newcomer));
      assert.equal(response.headers.get("x-middleware-next"), "1");
      assert.equal(response.headers.get("x-middleware-rewrite"), null);
    });
    await t.test("a runner POST reaches its independent bearer authentication", async () => {
      const response = await middleware(await request("/api/studio/runner", undefined, "POST"));
      assert.equal(response.headers.get("x-middleware-next"), "1");
      const download = await middleware(await request("/api/studio/runner"));
      assert.equal(download.status, 401);
    });
    await t.test("Studio never exposes private project, gateway or desktop APIs", async () => {
      for (const path of ["/api/projects", "/api/hosted/proxy", "/api/cue-desktop", "/api/studio-bridge"]) {
        const response = await middleware(await request(path, newcomer));
        assert.equal(response.status, 404, path);
        assert.equal(response.headers.get("x-middleware-rewrite"), null);
      }
    });
    await t.test("an absent session and a private-Hub session cannot impersonate a Studio user", async () => {
      for (const identity of [undefined, { email: "private-owner@example.test", autossGoogle: true }]) {
        const response = await middleware(await request("/api/studio", identity));
        assert.equal(response.status, 401);
      }
    });
    await t.test("a loopback preview does not redirect to the same address forever", async () => {
      process.env.NEXTAUTH_URL = "http://127.0.0.1:39264";
      try {
        const response = await middleware(new NextRequest(process.env.NEXTAUTH_URL + "/login", { headers: { host: "127.0.0.1:39264" } }));
        assert.equal(response.headers.get("x-middleware-next"), "1");
      } finally { process.env.NEXTAUTH_URL = settings.NEXTAUTH_URL; }
    });
    await t.test("private hosted mode retains its exact owner allowlist and proxy", async () => {
      process.env.AUTOSS_STUDIO_ONLY = "0";
      const previous = process.env.AUTOSS_HOSTED;
      process.env.AUTOSS_HOSTED = "1";
      try {
        const owner = await middleware(await request("/api/projects", {
          email: "private-owner@example.test", autossGoogle: true,
        }));
        assert.equal(new URL(owner.headers.get("x-middleware-rewrite")!).pathname, "/api/hosted/proxy");
        for (const identity of [undefined, newcomer, { email: "new-person@example.test", autossGoogle: true }]) {
          const denied = await middleware(await request("/api/projects", identity));
          assert.equal(denied.status, 401);
        }
      } finally {
        if (previous === undefined) delete process.env.AUTOSS_HOSTED; else process.env.AUTOSS_HOSTED = previous;
        process.env.AUTOSS_STUDIO_ONLY = "1";
      }
    });
  } finally {
    for (const [key, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { appendCloudEvent, cloudCapability, cloudContinuationPrompt, cloudWire, decideCloudJob, equalSecret, type CloudEvent, type CloudJob } from "../src/lib/cloud-poke-protocol";
import { createCloudPokeMcp } from "../src/lib/cloud-poke-mcp";

const now = "2026-11-30T10:00:00.000Z";
const fixture = (): CloudJob => ({ id: randomUUID(), project: "프로젝트 A", prompt: "검토를 요청합니다.", created: now, updated: now, state: "waiting", events: [] });
const event = (kind: CloudEvent["kind"], text = "실제 답변"): CloudEvent => ({ id: randomUUID(), kind, text, at: now, providerUser: "fixture-poke-user" });

test("callbacks are request and owner scoped; a Unicode bearer cannot throw", () => {
  process.env.AUTOSS_DEVICE_SECRET = "a".repeat(64);
  const job = fixture(), capability = cloudCapability("a@example.com", job.id);
  assert.equal(equalSecret(capability, cloudCapability("a@example.com", job.id)), true);
  assert.equal(equalSecret(capability, cloudCapability("b@example.com", job.id)), false);
  assert.equal(equalSecret(capability, cloudCapability("a@example.com", randomUUID())), false);
  assert.equal(equalSecret("가".repeat(64), "a".repeat(64)), false);
  assert.match(cloudWire("a@example.com", job), /kind=approval/);
  assert.match(cloudWire("a@example.com", job), new RegExp(job.id));
});
test("retries preserve the exact event and cannot replace a final or approve a question", () => {
  const first = event("progress"), job = appendCloudEvent(fixture(), first);
  assert.equal(appendCloudEvent(job, { ...first, at: "later" }), job);
  assert.throws(() => appendCloudEvent(job, { ...first, text: "changed" }));
  const finished = appendCloudEvent(job, event("final"));
  assert.equal(finished.state, "completed");
  assert.throws(() => appendCloudEvent(finished, event("progress")));
  const waiting = appendCloudEvent(fixture(), event("approval", "보낼까요?"));
  assert.equal(waiting.state, "approval");
  assert.throws(() => appendCloudEvent(waiting, event("final")));
  assert.equal(waiting.decision, undefined);
});
test("only an owner decision reserves one continuation and conflicting decisions fail", () => {
  const waiting = appendCloudEvent(fixture(), event("approval"));
  const decision = randomUUID(), child = randomUUID();
  const answered = decideCloudJob(waiting, "거절합니다", decision, child, now);
  assert.equal(answered.decision?.child, child);
  assert.equal(decideCloudJob(answered, "거절합니다", decision, randomUUID(), now), answered);
  assert.throws(() => decideCloudJob(answered, "승인합니다", randomUUID(), randomUUID(), now));
  assert.throws(() => decideCloudJob(fixture(), "승인합니다", randomUUID(), randomUUID(), now));
  assert.equal(waiting.decision, undefined);
});
test("successive long approval questions keep the full original request without growing the prompt recursively", () => {
  const root = { ...fixture(), prompt: "원".repeat(12000) };
  const first = decideCloudJob(appendCloudEvent(root, event("approval", "질".repeat(20000))), "답".repeat(4000), randomUUID(), randomUUID(), now);
  const prompt = cloudContinuationPrompt(first);
  assert.ok(prompt.length < 40000); assert.ok(prompt.includes(root.prompt));
  const next = { ...fixture(), originPrompt: root.prompt, prompt, events: [event("approval", "둘".repeat(20000))] };
  next.state = "approval";
  const second = cloudContinuationPrompt(decideCloudJob(next, "거절", randomUUID(), randomUUID(), now));
  assert.ok(second.length < 40000); assert.ok(second.includes(root.prompt)); assert.ok(!second.includes("질".repeat(20000)));
});
test("real SDK HTTP transport authenticates discovery and records only the capability-bearing Poke tool", async () => {
  Object.assign(process.env, { AUTOSS_DEVICE_SECRET: "a".repeat(64), GOOGLE_CLIENT_ID: "test", GOOGLE_CLIENT_SECRET: "test", NEXTAUTH_SECRET: "b".repeat(64),
    AUTH_ALLOWED_EMAILS: "a@example.com", NEXTAUTH_URL: "https://autoss.example.com", BLOB_READ_WRITE_TOKEN: "test", AUTOSS_POKE_OWNER: "a@example.com", POKE_API_KEY: "fixture-key", AUTOSS_POKE_MCP_KEY: "c".repeat(64) });
  const job = fixture(); let calls = 0;
  const handler = createCloudPokeMcp(async (email, id, token, entry) => {
    assert.equal(email, "a@example.com"); assert.equal(id, job.id); assert.equal(token, cloudCapability(email, id));
    calls++; return appendCloudEvent(job, entry);
  });
  const rpc = (body: object, auth = "Bearer " + "c".repeat(64), origin?: string) => handler(new Request("https://autoss.example.com/api/hosted/poke-mcp", {
    method: "POST", headers: { Authorization: auth, "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...(origin ? { Origin: origin } : {}) }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, ...body }),
  }));
  assert.equal((await rpc({ method: "tools/list" }, "Bearer wrong")).status, 401);
  assert.equal((await rpc({ method: "tools/list" }, undefined, "https://evil.example")).status, 403);
  const initialized = await rpc({ method: "initialize", params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "test", version: "1" } } });
  assert.equal(initialized.status, 200);
  const discovery = await rpc({ method: "tools/list" });
  assert.equal((await discovery.json()).result.tools[0].name, "autoss_submit_result");
  const result = await rpc({ method: "tools/call", params: { name: "autoss_submit_result", arguments: { request_id: job.id, callback_token: cloudCapability("a@example.com", job.id), event_id: randomUUID(), kind: "approval", text: "확인해 주세요" } } });
  const value = await result.json(); assert.equal(value.result.isError, undefined); assert.equal(calls, 1);
  assert.match(value.result.content[0].text, /approval/);
  const forbidden = await rpc({ method: "tools/call", params: { name: "approve_owner_request", arguments: {} } });
  assert.equal((await forbidden.json()).result.isError, true); assert.equal(calls, 1);
});

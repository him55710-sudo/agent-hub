import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serviceSetup } from "../src/lib/service-setup";
import type { AndroidJob } from "../src/lib/android-bridge";
import type { BrowserJob } from "../src/lib/browser-bridge";

test("setup distinguishes bindings, current transport readiness and verified historical replies", t => {
  const dir = mkdtempSync(join(tmpdir(), "autoss-service-setup-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const save = (filename: string, value: unknown) => writeFileSync(join(dir, filename), JSON.stringify(value));
  const now = Date.now();
  const stamp = (minutesAgo: number) => new Date(now - minutesAgo * 60_000).toISOString();
  const get = (role: string) => serviceSetup(dir, now).find(row => row.role === role);
  assert.equal(serviceSetup(dir, now).length, 6);
  assert.equal(get('Cue')?.state,'unconfigured');
  assert.ok(['android','native-desktop'].includes(get('Cue')!.route));

  const selector = { resource: "example", description: "", className: "android.widget.TextView" };
  const app = { package: "com.vooy.mobile", input: selector, send: selector, response: selector };
  save("android-bridge.json", { serial: "127.0.0.1:5555", apps: { Vooy: app } });
  const job: AndroidJob = { id: "matched", role: "Vooy", body: "업무 확인", at: stamp(20),
    state: "reply", wireText: "", reply: "실제 회신", replyAt: stamp(10),
    device: { runtime: "app-player", serial: "127.0.0.1:5555", package: app.package } };
  save("android-jobs.json", [job,
    { ...job, id: "reference", body: "참고 자료 1", replyAt: stamp(7) },
    { ...job, id: "foreign-device", replyAt: stamp(5), device: { ...job.device, serial: "127.0.0.1:15555" } },
    { ...job, id: "unconfirmed", replyAt: stamp(4), state: "submitted" },
  ]);
  assert.deepEqual(get("Vooy"), { role: "Vooy", route: "android", state: "saved", receiptAt: stamp(10) });

  const url = "https://chatgpt.com/dots/setup-fixture";
  const binding = { transport: "ego", egoSpaceId: 1, bindings: { Dot: { url, recipient: "Dot" } } };
  save("browser-bridge.json", binding);
  save("ego-browser-state.json", { lastSeen: stamp(0), roles: { Dot: { ready: true, url, detail: "" } } });
  const web: BrowserJob = { id: "dot-valid", role: "Dot", body: "요청", target: url, at: stamp(15),
    state: "reply", origin: { runId: "project", stepId: "dot", title: "검증" },
    outgoing: { body: "요청", messageId: "out", url, at: stamp(15) },
    reply: { role: "Dot", direction: "received", body: "결과", messageId: "in", url, at: stamp(12) } };
  save("browser-jobs.json", [web, { ...web, id: "unobserved-send", outgoing: undefined,
    reply: { ...web.reply, at: stamp(2) } }]);
  assert.deepEqual(get("Dot"), { role: "Dot", route: "browser", state: "ready", receiptAt: stamp(12) });
  save("browser-bridge.json", { ...binding, paused: true });
  assert.deepEqual(get("Dot"), { role: "Dot", route: "browser", state: "paused", receiptAt: stamp(12) });
  save("projects.json", [{ id: "project", stages: [{ id: "dot", roundId: "vote" }],
    council: { rounds: [{ id: "vote", agenda: "roleVote" }] } }]);
  assert.equal(get("Dot")?.receiptAt, undefined);
});

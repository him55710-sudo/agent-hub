import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { test, type TestContext } from "node:test";
import { pathToFileURL } from "node:url";

const { continuitySample, recordContinuity, readContinuity } =
  await import(pathToFileURL(resolve("../scripts/linux/Get-HubContinuity.mjs")).href);
const minute = 60_000;
const now = Date.parse("2026-11-28T01:00:00Z");
const iso = (at: number) => new Date(at).toISOString();

function privateRoot(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "agenthub-linux-continuity-"));
  t.after(() => {
    assert.equal(resolve(dirname(root)), resolve(tmpdir()));
    assert.ok(basename(root).startsWith("agenthub-linux-continuity-"));
    rmSync(root, { recursive: true, force: true });
  });
  return root;
}

test("continuity assigns gaps, restarts and missing Telegram proof to unobserved time", t => {
  const root = privateRoot(t);
  const health = (at: number, boot: number) => ({
    ok: true,
    engine: { state: "running", startedAt: iso(boot), lastSuccessfulTick: iso(at) },
    telegram: { enabled: true, groupBound: true, needsAttention: false },
  });
  const firstBoot = now - 100 * minute, secondBoot = now - 11 * minute;
  for (const [ago, boot] of [[14, firstBoot], [12, firstBoot], [10, secondBoot], [8, secondBoot], [2, secondBoot]]) {
    const at = now - ago * minute;
    recordContinuity(root, continuitySample(health(at, boot), at));
  }
  const at = now - minute, sample = health(at, secondBoot);
  appendFileSync(join(root, "ops", "reports", iso(now - 13 * minute).slice(0, 10) + ".jsonl"),
    JSON.stringify({ at: iso(now - 13 * minute), state: "health-probe-failed" }) + "\n");
  recordContinuity(root, continuitySample({ ...sample, telegram: undefined }, at));
  recordContinuity(root, continuitySample(undefined, now, true));
  const window = readContinuity(root, now).last24Hours;
  assert.equal(window.observedHealthyMinutes, 2);
  assert.equal(window.observedUnhealthyMinutes, 0);
  assert.equal(window.unobservedMinutes, 1438);
  assert.equal(window.longestHealthyMinutes, 2);
  assert.equal(window.observedAllSixReadyMinutes, 0);
  assert.equal(window.unobservedTeamMinutes, 1440);
  assert.equal(readContinuity(root, now).lastSampleState, "unhealthy");
});

test("team readiness requires six observed routes at both ends of a healthy interval", t => {
  const root = privateRoot(t), roles = ["Cue", "Pickle", "Vooy", "Dot", "Instinct", "Poke"];
  const ready = Object.fromEntries(roles.map(role => [role, { state:"ready", ignored:"private value" }]));
  const blocked = {...ready, Poke:{state:"limited",ignored:"provider content"}};
  const unknown = {...ready, Vooy:{state:"unobserved",ignored:"not proof"}};
  const startedAt=iso(now-120*minute);
  function sample(offset:number, routes: typeof ready) {
    const at=now-offset*minute;
    recordContinuity(root, continuitySample({ok:true,engine:{state:"running",startedAt,lastSuccessfulTick:iso(at)},
      telegram:{enabled:true,groupBound:true,needsAttention:false},transports:routes}, at));
  }
  sample(10,ready);sample(8,ready);sample(6,unknown);sample(4,blocked);sample(2,blocked);sample(0,ready);
  const report=readContinuity(root,now), window=report.last24Hours;
  assert.equal(window.observedHealthyMinutes,10);
  assert.equal(window.observedAllSixReadyMinutes,2);
  assert.equal(window.observedTeamBlockedMinutes,2);
  assert.equal(window.unobservedTeamMinutes,1436);
  assert.equal(window.longestAllSixReadyMinutes,2);
  assert.deepEqual(report.lastTransportStates,Object.fromEntries(roles.map(role=>[role,"ready"])));
});

test("collaboration counts only matching source receipts, including Instinct's confirmed fallback mail", t => {
  const root = privateRoot(t), directory = join(root, "data");
  mkdirSync(directory);
  const save = (file: string, value: unknown) => writeFileSync(join(directory, file + ".json"), JSON.stringify(value));
  const started = iso(now - 2 * minute), finished = iso(now - minute);
  const roles = ["Cue", "Pickle", "Vooy", "Dot", "Instinct", "Poke"];
  const base = roles.map(role => ({ id: role + "-step", role, status: "done", started, finished,
    result: "Actual " + role + " result" }));
  const packet = (step: typeof base[0]) => `[FROM:${step.role}]\nAH-DONE ${step.id} ${step.role}\n${step.result}\nAH-END`;
  const native = base.slice(0, 3);
  const [dot, instinct, poke] = base.slice(3);
  const receipt = { role: "Dot", direction: "received", url: "dot-fixture", messageId: "actual-dot", at: finished, body: packet(dot) };
  const gmail = { id: "reply-mail", at: finished, from: "Instinct <instinct@example.test>", sent: false, body: packet(instinct) };
  save("android-jobs", native.map(step => ({ id: step.id, role: step.role, state: "reply", device: { serial: "fixture" },
    origin: { runId: "real", stepId: step.id }, reply: packet(step), replyAt: finished })));
  save("browser-jobs", [
    { id: "existing-dot", role: "Dot", state: "reply", origin: { runId: "real", stepId: dot.id }, target: receipt.url, reply: receipt },
    { id: "old-instinct", role: "Instinct", state: "uncertain", origin: { runId: "real", stepId: instinct.id } },
  ]);
  save("mail-deliveries", [{ id: instinct.id, role: "Instinct", state: "sent", threadId: "original-thread",
    messageId: "sent-mail", recipient: "instinct@example.test" }]);
  const real = { id: "real", title: "Verified collaboration", mode: "connected", telegramTeam: true, stages: [
    ...native.map(step => ({ ...step, androidJobId: step.id })),
    { ...dot, browserJobId: "existing-dot", browserReply: receipt },
    { ...instinct, browserJobId: "old-instinct", threadId: "original-thread", instinctMailFallback: true, replies: [gmail] },
    { ...poke, messengerReply: { id: "actual-poke", channel: "Telegram",
      body: packet(poke).replace("[FROM:Poke]\n", "[FROM:Poke]\n\n"), at: finished } },
  ] };
  save("projects", [real, { ...real, id: "local-only", mode: "codex" },
    { id: "wrong-mail", title: "Wrong sender", mode: "connected", telegramTeam: true,
      stages: [{ ...real.stages[4], replies: [{ ...gmail, from: "different@example.test" }] }] }]);
  const window = readContinuity(root, now).last24Hours;
  assert.deepEqual(window.verifiedProjectReplies, Object.fromEntries(roles.map(role => [role, 1])));
  assert.deepEqual(window.projectsWithAllSixRoles, [{ id: "real", title: real.title }]);
  assert.equal(window.unobservedMinutes, 1440);
});

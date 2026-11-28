import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { activitySnapshot, collectActivity } from "../src/lib/agent-activity";
import type { AndroidJob } from "../src/lib/android-bridge";
import type { BrowserJob } from "../src/lib/browser-bridge";
import type { ProjectRun, Step } from "../src/lib/project-plan";

test("current dispatch excludes delivered reference parts and includes a pending Poke API reply", () => {
  const dir = mkdtempSync(join(tmpdir(), "hub-dispatch-"));
  const at = "2026-11-26T18:00:00Z";
  const cueStep: Step = {
    id: "cue-work", role: "Cue", work: "검토", status: "waiting",
    androidJobId: "cue-work", androidContextIds: ["first", "last"],
  };
  const makeRun = (id: string, step: Step): ProjectRun => ({
    id, title: id, brief: "검토", project: "hub", at, context: "",
    mode: "connected", paused: false, stages: [step],
  });
  const cueRun = makeRun("cue-project", cueStep);
  const pokeRun = makeRun("poke-project", {
    id: "poke-work", role: "Poke", work: "검토", status: "waiting",
    started: at, requestBody: "원문 대조", pokeDelivery: "accepted", pokeReplyChannel: "notion",
  });
  const job = (id: string): AndroidJob => ({
    id, role: "Cue", state: "submitted", wireFormat: "readable", at,
    body: "참고 자료 1 · 업무 번호 cue-work", wireText: "메시지",
    detail: "실제 앱의 입력·전송 확인 · 서비스 답변 대기",
    device: { runtime: "desktop", serial: "127.0.0.1:6610", package: "ai.manus.agents" },
    origin: { runId: cueRun.id, stepId: cueStep.id, title: cueRun.title, from: "team" },
  });
  const save = (file: string, value: unknown) => writeFileSync(join(dir, file), JSON.stringify(value));
  try {
    save("projects.json", [cueRun, pokeRun]);
    save("android-jobs.json", [job("first"), job("last")]);
    assert.deepEqual(activitySnapshot(dir).running.map(item => item.requestId), ["last", "poke-work"]);
    save("android-jobs.json", [job("first"), job("last"), { ...job("cue-work"), body: "검토 요청" }]);
    const current = activitySnapshot(dir);
    assert.deepEqual(current.running.map(item => item.requestId), ["cue-work", "poke-work"]);
    assert.equal(current.running[1].channel, "Poke API · Notion 또는 Telegram");
    assert.ok(current.records.some(row => row.jobId === "first" && row.reference));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a saved browser request changes delivery status in place using transport proof", () => {
  const dir = mkdtempSync(join(tmpdir(), "hub-browser-dispatch-"));
  const at = "2026-11-26T18:00:00Z";
  const target = "https://chatgpt.com/dots/verified~fixture";
  const request: BrowserJob = {
    id: "fixture-request", role: "Dot", state: "uncertain", at, target,
    body: "Original browser request",
    origin: { runId: "fixture-run", stepId: "fixture-step", title: "Fixture" },
  };
  const save = (file: string, value: unknown) => writeFileSync(join(dir, file), JSON.stringify(value));
  try {
    save("browser-jobs.json", [request]);
    const [initial] = collectActivity(dir);
    assert.equal(initial.browserDelivery, "uncertain");
    const legacy = { ...initial };
    delete legacy.browserDelivery;
    save("activity-journal.json", [legacy]);
    const recovered = collectActivity(dir);
    assert.equal(recovered.length, 1);
    assert.equal(recovered[0].id, initial.id);
    assert.equal(recovered[0].browserDelivery, "uncertain");

    save("browser-jobs.json", [{ ...request, state: "sent" }]);
    assert.equal(collectActivity(dir)[0].browserDelivery, "uncertain");
    save("browser-jobs.json", [{
      ...request, state: "sent",
      outgoing: { at, url: target, messageId: "actual-outgoing", body: request.body },
    }]);
    const updated = collectActivity(dir);
    assert.equal(updated.length, 1);
    assert.equal(updated[0].id, initial.id);
    assert.equal(updated[0].browserDelivery, "sent");
    assert.deepEqual(JSON.parse(readFileSync(join(dir, "activity-journal.json"), "utf8")), updated);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

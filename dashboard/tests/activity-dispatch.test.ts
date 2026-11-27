import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { activitySnapshot } from "../src/lib/agent-activity";
import type { AndroidJob } from "../src/lib/android-bridge";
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

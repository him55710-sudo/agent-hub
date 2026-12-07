import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { collaborationPlan, discussionPlan, telegramDiscussionPlan, participants } from "../src/lib/discussion";
import { readTeamSelection, saveTeamSelection } from "../src/lib/team-setup";
import { activeSteps, makeHandoff, type ProjectRun } from "../src/lib/project-plan";

test("a selected team never routes work to a service outside that team", () => {
  for (const roles of [["Dot", "Vooy", "Pickle"], ["Instinct", "Poke"], ["Cue", "Dot"]] as const) {
    const plan = collaborationPlan([...roles]);
    assert.ok(plan.every(step => roles.some(role => role === step.role)));
    assert.equal(plan[0].phase, "plan");
    assert.equal(plan.at(-1)?.phase, "synthesis");
    assert.ok(plan.some(step => step.phase === "review"));
    assert.equal(plan.filter(step => step.phase === "contribution").length, roles.length);
    assert.equal(plan.filter(step => step.phase === "review").length, roles.length);
  }
  assert.deepEqual(discussionPlan(["Vooy"]).map(step => step.role), ["Vooy"]);
});

test("peer review receives real drafts and synthesis receives review feedback in order", () => {
  const run: ProjectRun = {
    id: "test", project: "hub", title: "서비스 기획", brief: "시제품을 만들어 줘", context: "",
    mode: "connected", collaboration: true, paused: false, at: "now",
    stages: collaborationPlan(["Dot", "Vooy", "Pickle"]).map((step, i) =>
      ({ ...step, id: String(i), turnId: "test", messageVersion: 2, status: "pending" })),
  };
  assert.deepEqual(activeSteps(run).map(step => step.role), ["Dot"]);
  assert.ok(makeHandoff(run, 0).includes("팀원별 담당 업무"));
  run.stages[0].status = "done";
  run.stages[0].result = "Dot 배정문";
  assert.deepEqual(activeSteps(run).map(step => step.role), ["Dot", "Vooy", "Pickle"]);
  for (const step of run.stages.filter(step => step.phase === "contribution")) {
    step.status = "done";
    step.result = step.role + " 실제 초안";
  }
  const reviewIndex = run.stages.findIndex(step => step.phase === "review");
  const review = makeHandoff(run, reviewIndex);
  assert.ok(review.includes("Vooy 실제 초안"));
  assert.ok(review.includes("Pickle 실제 초안"));
  assert.ok(review.includes("Dot 배정문"));
  assert.ok(!review.includes("Cue 배정문"));
  for (const step of run.stages.filter(step => step.phase === "review")) {
    step.status = "done";
    step.result = step.role + " 수정 의견";
  }
  assert.deepEqual(activeSteps(run).map(step => step.phase), ["synthesis"]);
  const final = makeHandoff(run, run.stages.length - 1);
  assert.ok(final.includes("Vooy 수정 의견"));
  assert.ok(final.includes("Pickle 수정 의견"));
});

test("team selection persists and rejects invalid updates without losing the saved team", () => {
  const dir = mkdtempSync(join(tmpdir(), "hub-team-"));
  try {
    assert.deepEqual(readTeamSelection(dir), participants);
    saveTeamSelection(dir, ["Dot", "Pickle"]);
    assert.deepEqual(readTeamSelection(dir), ["Dot", "Pickle"]);
    for (const roles of [[], ["Dot", "Dot"], ["unknown"], null])
      assert.throws(() => saveTeamSelection(dir, roles));
    assert.deepEqual(readTeamSelection(dir), ["Dot", "Pickle"]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

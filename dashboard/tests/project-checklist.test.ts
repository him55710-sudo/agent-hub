import test from "node:test";
import assert from "node:assert/strict";
import { checklistStatus, checklistSteps, completionDay, projectCompletion, workspaceOverview } from "../src/lib/project-checklist";
import type { Meeting } from "../src/lib/kirio";
import type { ProjectRun, Step } from "../src/lib/project-plan";

const at = "2026-11-28T14:00:00.000Z";
const finished = "2026-11-28T15:05:00.000Z";
const cue: Step = { id: "cue", role: "Cue", work: "기획", status: "done", finished };
const run: ProjectRun = { id: "project", project: "hub", title: "프로젝트", brief: "작업 목표", context: "공유 문서 원문", mode: "connected", at, paused: false, stages: [cue] };
const finalVote: Meeting = { id: "last", agenda: "finalVote", opened: at, deadline: Date.parse(finished), attempt: 1, material: "투표 원문" };

test("regular projects use their latest completion timestamp, grouped by the Seoul date", () => {
  const result = { ...run, stages: [cue, { ...cue, id: "earlier", finished: at }] };
  assert.equal(checklistStatus(result), "complete");
  assert.equal(projectCompletion(result), finished);
  assert.equal(completionDay(finished), "2026-11-29");
  assert.equal(checklistSteps(result)[0].checked, true);
});

test("a finished council keeps its real vote timestamp even when one service did not reply", () => {
  const council: ProjectRun = { ...run, stages: [{ ...cue, status: "attention" }], council: {
    state: "complete", track: "operations", continuous: false, allowCode: false,
    rounds: [{ ...finalVote, closed: finished, locked: true, outcome: "최종 확정" }],
  } };
  assert.equal(checklistStatus(council), "complete");
  assert.equal(projectCompletion(council), finished);
  assert.equal(checklistSteps(council)[0].detail, "최종 확정");
});

test("the compact view retains route and step identity but excludes private live ballot material", () => {
  const live: ProjectRun = { ...run,
    stages: [{ ...cue, roundId: finalVote.id, result: "비공개 개별 판단", detail: "비공개 상세",
      messengerReply: { id: "receipt", at: finished, body: "메신저 원본", channel: "WhatsApp" } }],
    council: { state: "active", track: "operations", continuous: false, allowCode: true,
      rounds: [{ ...finalVote, outcome: "잠기지 않은 결과" }] },
  };
  const view = workspaceOverview([live]);
  assert.equal(view.runs[0].id, run.id);
  assert.equal(view.runs[0].stages[0].id, cue.id);
  for (const value of ["공유 문서 원문", "비공개 개별 판단", "비공개 상세", "메신저 원본", "잠기지 않은 결과", "투표 원문"])
    assert.equal(JSON.stringify(view).includes(value), false);
  assert.deepEqual(view.actualReplies, {});
});

import test from "node:test";
import assert from "node:assert/strict";
import { makeOperationsReview } from "../src/lib/operations-review";
import type { ActivityEntry } from "../src/lib/agent-activity";
import type { ProjectRun, Step } from "../src/lib/project-plan";

test("the wait policy changes only after future samples outperform the incumbent", () => {
  const now = Date.parse("2026-11-27T04:00:00Z");
  const minute = 60_000;
  const results = Array.from({ length: 12 }, (_, index) => {
    const at = new Date(now - (100 - index) * minute).toISOString();
    return {
      step: { id: "step-" + index, role: "Cue", work: "운송 확인", status: "done",
        result: "수신 확인", started: new Date(Date.parse(at) - 4 * minute).toISOString(), finished: at } as Step,
      actual: { id: "receipt-" + index, role: "Cue", at, reference: false, direction: "incoming", actor: "Cue 실제 서비스",
        channel: "로컬 ADB", runId: "run", stepId: "step-" + index, jobId: "step-" + index,
        scope: "project", title: "운송 확인", body: "수신 확인" } as ActivityEntry,
    };
  });
  const stuck = { id: "stuck", role: "Cue", work: "운송 확인", status: "waiting",
    started: new Date(now - 5 * minute).toISOString() } as Step;
  const run = { id: "run", mode: "connected", stages: [...results.map(x => x.step), stuck] } as ProjectRun;
  const journal = results.map(x => x.actual);
  journal.push({ ...journal[0], id: "repeat", jobId: "step-0" }, { ...journal[1], id: "reference", reference: true });
  const first = makeOperationsReview([run], journal, {}, now);
  assert.equal(first.report.roles[0].policy.waitMinutes, 4);
  assert.equal(first.report.roles[0].policy.trials?.[0]?.holdout, 4);
  assert.equal(first.report.roles[0].hours[11].replies, 12);
  assert.equal(first.report.inbox[0]?.stepId, "stuck");
  assert.deepEqual(makeOperationsReview([run], journal, first.next, now).next, first.next);
  const omitted = makeOperationsReview([run], journal.filter(row => row.stepId !== "step-11"), {}, now);
  assert.equal(omitted.report.roles[0].policy.waitMinutes, 12);
  assert.equal(omitted.report.inbox.length, 0);
});

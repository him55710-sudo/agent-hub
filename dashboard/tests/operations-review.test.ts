import test from "node:test";
import assert from "node:assert/strict";
import { makeOperationsReview } from "../src/lib/operations-review";
import type { ActivityEntry } from "../src/lib/agent-activity";
import type { ProjectRun, Step } from "../src/lib/project-plan";

const now = Date.parse("2026-11-27T04:00:00Z");
const minute = 60_000;
function receipt(index: number, finished: number, duration: number) {
  const at = new Date(finished).toISOString();
  return {
    step: { id: "step-" + index, role: "Cue", work: "운송 확인", status: "done",
      result: "수신 확인", started: new Date(finished - duration * minute).toISOString(), finished: at } as Step,
    actual: { id: "receipt-" + index, role: "Cue", at, reference: false, direction: "incoming", actor: "Cue 실제 서비스",
      channel: "로컬 ADB", runId: "run", stepId: "step-" + index, jobId: "step-" + index,
      scope: "project", title: "운송 확인", body: "수신 확인" } as ActivityEntry,
  };
}
const priorReceipts = () => Array.from({length:12}, (_,index)=>receipt(index, now-(100-index)*minute,4));
function inputs(results: ReturnType<typeof receipt>[], extras: Step[] = []) {
  return {
    run: {id:"run",mode:"connected",stages:[...results.map(result=>result.step), ...extras]} as ProjectRun,
    journal: results.map(result=>result.actual),
  };
}

test("the wait policy changes only after future samples outperform the incumbent", () => {
  const stuck = { id: "stuck", role: "Cue", work: "운송 확인", status: "waiting",
    started: new Date(now - 5 * minute).toISOString() } as Step;
  const {run,journal}=inputs(priorReceipts(),[stuck]);
  journal.push({ ...journal[0], id: "repeat", jobId: "step-0" }, { ...journal[1], id: "reference", reference: true });
  const first = makeOperationsReview([run], journal, {}, now);
  assert.equal(first.report.roles[0].policy.waitMinutes, 4);
  assert.equal(first.report.roles[0].policy.trials?.[0]?.holdout, 4);
  assert.equal(first.report.roles[0].hours[11].replies, 12);
  assert.deepEqual(first.report.roles[0].periods[1],{startHour:6,count:12,p90:4});
  assert.deepEqual(first.report.roles[0].followUp,{count:0,required:8});
  assert.equal(first.report.inbox[0]?.stepId, "stuck");
  assert.deepEqual(makeOperationsReview([run], journal, first.next, now).next, first.next);
  const omitted = makeOperationsReview([run], journal.filter(row => row.stepId !== "step-11"), {}, now);
  assert.equal(omitted.report.roles[0].policy.waitMinutes, 12);
  assert.equal(omitted.report.inbox.length, 0);
});

test("an adopted threshold uses only new work, then restores the previous threshold when it underperforms", () => {
  const before = priorReceipts();
  const initial = inputs(before);
  const adopted = makeOperationsReview([initial.run],initial.journal,{},now);
  const newer = Array.from({length:8},(_,index)=>receipt(12+index,now+(20+index)*minute,12));
  const late = receipt(20,now+8*minute,10);
  const checking = inputs([...before,...newer.slice(0,7),late]);
  const incomplete = makeOperationsReview([checking.run],checking.journal,adopted.next,now+29*minute);
  assert.deepEqual(incomplete.report.roles[0].followUp,{count:7,required:8});
  assert.deepEqual(incomplete.next,adopted.next);
  assert.deepEqual(incomplete.report.roles[0].periods[2],{startHour:12,count:8,p90:12});
  const ready=inputs([...before,...newer,late]);
  const result = makeOperationsReview([ready.run],ready.journal,incomplete.next,now+30*minute);
  assert.equal(result.next.Cue?.waitMinutes,12);
  assert.equal(result.next.Cue?.followUp,undefined);
  const trial = result.next.Cue?.trials?.at(-1);
  assert.equal(trial?.mode,"after-activation");
  assert.equal(trial?.holdout,8);
  assert.equal(trial?.accepted,false);
  assert.ok(trial!.candidateLoss > trial!.baselineLoss);
  assert.deepEqual(makeOperationsReview([ready.run],ready.journal,result.next,now+minute*31).next,result.next);
});

test("an older active policy starts checking prospectively and retains the threshold on later good results", () => {
  const before = priorReceipts();
  const initial = inputs(before);
  const history = {Cue:{waitMinutes:4,evaluated:12,through:"step-11",
    trials:[{before:12,candidate:4,baselineLoss:8,candidateLoss:0,holdout:4,accepted:true}]}};
  const seeded=makeOperationsReview([initial.run],initial.journal,history,now);
  assert.deepEqual(seeded.next.Cue?.followUp,{previous:12,since:now});
  const ready=inputs([...before,...Array.from({length:8},(_,i)=>receipt(12+i,now+(10+i)*minute,4))]);
  const verified=makeOperationsReview([ready.run],ready.journal,seeded.next,now+18*minute);
  assert.equal(verified.next.Cue?.waitMinutes,4);
  assert.equal(verified.next.Cue?.followUp,undefined);
  assert.equal(verified.next.Cue?.trials?.at(-1)?.accepted,true);
  assert.ok(verified.next.Cue?.trials?.at(-1)?.checkedAt);
});

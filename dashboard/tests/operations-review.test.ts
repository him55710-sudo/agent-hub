import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeOperationsReview } from "../src/lib/operations-review";
import { changeHostedLink, hostedLinkStatus, syncHostedSnapshot } from "../src/lib/hosted-link";
import { decodeHostedSnapshot } from "../src/lib/hosted-snapshot";
import { transportTimeout } from "../src/lib/kirio";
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
  assert.deepEqual(first.report.roles[0].periods[1],{startHour:6,count:12,p90:4,confirmedWaiting:0});
  assert.deepEqual(first.report.roles[0].followUp,{count:0,required:8});
  assert.equal(first.report.inbox[0]?.stepId, "stuck");
  assert.deepEqual(makeOperationsReview([run], journal, first.next, now).next, first.next);
  const omitted = makeOperationsReview([run], journal.filter(row => row.stepId !== "step-11"), {}, now);
  assert.equal(omitted.report.roles[0].policy.waitMinutes, 12);
  assert.equal(omitted.report.inbox.length, 0);
});

test("a confirmed open reply prevents a fast-only tightening without becoming a completed sample", () => {
  const awaiting = { id: "current", role: "Cue", work: "운송 확인", status: "waiting", androidJobId: "native-job",
    started: new Date(now - 25 * minute).toISOString() } as Step;
  const {run,journal} = inputs(priorReceipts(), [awaiting]);
  const at = new Date(now - 15 * minute).toISOString();
  run.events = [{ stepId: awaiting.id, at, text: "원문 자료 1/2 전달 · 실제 앱의 입력·전송 확인 · 서비스 답변 대기" }];
  const referenceOnly = makeOperationsReview([run], journal, {}, now);
  assert.equal(referenceOnly.report.roles[0].confirmedWaiting, 0);
  assert.equal(referenceOnly.report.roles[0].policy.waitMinutes, 4);
  assert.equal(referenceOnly.report.inbox[0].reason, "발송 또는 회신 상태 확인");
  run.events.push({ stepId: awaiting.id, at, text: "실제 앱의 입력·전송 확인 · 서비스 답변 대기" });
  const observed = makeOperationsReview([run], journal, {}, now);
  assert.equal(observed.report.roles[0].policy.waitMinutes, 12);
  assert.equal(observed.report.roles[0].sampleSize, 12);
  assert.equal(observed.report.roles[0].confirmedWaiting, 1);
  assert.deepEqual(observed.report.roles[0].periods.map(period => period.confirmedWaiting), [0,0,1,0]);
  assert.equal(observed.report.roles[0].deferTightening, true);
  assert.equal(observed.report.inbox[0].minutes, 15);
  assert.equal(observed.report.inbox[0].reason, "발송 확인 · 회신 대기 기준 초과");
});

test("a transport hold preserves a confirmed outstanding reply in the inbox and wait-policy review", () => {
  const { run, journal } = inputs(priorReceipts());
  const waiting: Step = { id: "waiting", role: "Cue", work: "실제 회신 확인", roundId: "held", status: "waiting",
    androidJobId: "native-job", started: new Date(now - 25 * minute).toISOString() };
  const unconfirmed: Step = { ...waiting, id: "other", role: "Vooy", androidJobId: "another-job" };
  run.stages.push(waiting, unconfirmed);
  const contest = { kind: "entry" as const, key: "example", deadline: new Date(now + minute).toISOString() };
  const council: NonNullable<ProjectRun["council"]> = { track: "contest", state: "hold", continuous: false,
    allowCode: false, reason: transportTimeout,
    rounds: [{ id: "held", agenda: "evidence", opened: waiting.started!, deadline: now - minute, attempt: 2, material: "검토" }] };
  run.contest = contest;
  run.council = council;
  run.events = [{ stepId: waiting.id, at: new Date(now - 15 * minute).toISOString(),
    text: "실제 앱의 입력·전송 확인 · 서비스 답변 대기" }];

  const { report } = makeOperationsReview([run], journal, {}, now);
  assert.equal(report.roles[0].sampleSize, 12);
  assert.equal(report.roles[0].confirmedWaiting, 1);
  assert.equal(report.roles[0].deferTightening, true);
  assert.equal(report.roles[0].policy.waitMinutes, 12);
  assert.equal(report.roles[0].periods[2].confirmedWaiting, 1);
  assert.deepEqual(report.inbox.map(row => [row.stepId,row.reason,row.minutes]),
    [[waiting.id,"시간 만료로 보류 · 기존 요청의 회신 확인 중",15]]);

  for (const excluded of [
    { ...run, paused: true },
    { ...run, council: { ...council, reason: "별도의 검증 보류" } },
    { ...run, contest: { ...contest, deadline: new Date(now).toISOString() } },
  ]) {
    const { report } = makeOperationsReview([excluded], journal, {}, now);
    assert.equal(report.roles[0].confirmedWaiting, 0);
    assert.deepEqual(report.inbox, []);
  }
});

test("a device sends only confirmed waiting totals and time bands to the hosted dashboard", async t => {
  const dir = mkdtempSync(join(tmpdir(), "kirio-hosted-review-"));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  const waiting = { id: "private-job-id", role: "Cue", status: "waiting",
    work: "private work text", androidJobId: "android-id", started: new Date(now - 25 * minute).toISOString() } as Step;
  const { run, journal } = inputs(priorReceipts(),[waiting]);
  run.events = [{ stepId: waiting.id, at:new Date(now - 15 * minute).toISOString(),
    text:"실제 앱의 입력·전송 확인 · 서비스 답변 대기" }];
  const { report } = makeOperationsReview([run],journal,{},now);
  changeHostedLink(dir,{action:"connect",origin:"https://example.vercel.app",token:"test.device.signature"});
  let request: { url:string; body:string } | undefined;
  t.mock.method(globalThis,"fetch",async (url:URL,init:RequestInit) => {
    request = {url:url.href,body:String(init.body)};
    return new Response(null,{status:200});
  });
  await syncHostedSnapshot(dir,report);
  assert.ok(request);
  assert.equal(request.url,"https://example.vercel.app/api/hosted/push");
  const snapshot = decodeHostedSnapshot(JSON.parse(request.body));
  assert.deepEqual(snapshot?.roles[0].openReplies,{count:1,deferTightening:true});
  assert.deepEqual(snapshot?.roles[0].periods?.map(period=>period.confirmedWaiting),[0,0,1,0]);
  assert.equal(snapshot?.roles[0].samples,12);
  assert.doesNotMatch(request.body,/private-job-id|private work text|android-id|test\.device\.signature/);
  assert.ok(hostedLinkStatus(dir).lastSync);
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
  assert.deepEqual(incomplete.report.roles[0].periods[2],{startHour:12,count:8,p90:12,confirmedWaiting:0});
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

test("a time-specific threshold needs new jobs, follows their start hour and restores the common threshold after drift", () => {
  const proposed = Date.parse("2026-11-26T07:10:00Z");
  const history = [
    ...Array.from({length:12},(_,i)=>receipt(i,proposed-(900-i)*minute,12)),
    ...Array.from({length:12},(_,i)=>receipt(12+i,proposed-(70-i)*minute,4)),
  ];
  const first = inputs(history);
  const proposal = makeOperationsReview([first.run],first.journal,{},proposed);
  const role = proposal.report.roles[0];
  assert.equal(role.policy.waitMinutes,12);
  assert.deepEqual(role.periods[2].rule,{candidate:4,active:false,count:0,required:8});
  assert.equal(role.periods[0].rule,undefined);
  const newJobs=Array.from({length:8},(_,i)=>receipt(24+i,proposed+(10+i)*minute,4));
  const late=receipt(32,proposed+2*minute,10);
  const almost=inputs([...history,late,...newJobs.slice(0,7)]);
  const monitoring = makeOperationsReview([almost.run],almost.journal,proposal.next,proposed+17*minute);
  assert.deepEqual(monitoring.report.roles[0].periods[2].rule,{candidate:4,active:false,count:7,required:8});
  const ready=inputs([...history,late,...newJobs]);
  const enabled=makeOperationsReview([ready.run],ready.journal,monitoring.next,proposed+18*minute);
  assert.equal(enabled.report.roles[0].periods[2].check?.state,"applied");
  assert.equal(enabled.report.roles[0].periods[2].check?.count,8);
  assert.equal(enabled.report.roles[0].periods[2].rule?.active,true);

  const openAt = new Date(proposed + 4 * minute).toISOString();
  const open = { id: "current", mode: "connected", stages: [{ id: "current", role: "Cue", status: "waiting",
    started: openAt, browserSentAt: openAt }] } as ProjectRun;
  const deferred = makeOperationsReview([ready.run,open],ready.journal,monitoring.next,proposed+18*minute);
  assert.equal(deferred.report.roles[0].periods[2].rule?.active,false);
  assert.equal(deferred.report.roles[0].confirmedWaiting,1);

  const crossing=Date.parse("2026-11-26T09:05:00Z");
  const waiting=(id:string,start:number)=>({
    id,mode:"connected",stages:[{id,role:"Cue",status:"waiting",started:new Date(start).toISOString()}],
  }) as ProjectRun;
  const during=makeOperationsReview([ready.run,waiting("inside",crossing-8*minute),waiting("outside",crossing-5*minute)],
    ready.journal,enabled.next,crossing);
  assert.deepEqual(during.report.inbox.map(item=>[item.stepId,item.period]),[["inside",{startHour:12,limit:4}]]);
  assert.deepEqual(during.next,enabled.next);

  const drift=Date.parse("2026-11-27T06:30:00Z");
  const later=inputs([...history,late,...newJobs,...Array.from({length:8},(_,i)=>receipt(33+i,drift-(18-i)*minute,12))]);
  const restored=makeOperationsReview([later.run,waiting("after-rollback",drift-6*minute)],later.journal,enabled.next,drift);
  assert.equal(restored.report.roles[0].periods[2].check?.state,"restored");
  assert.equal(restored.report.roles[0].periods[2].rule,undefined);
  assert.equal(restored.report.roles[0].policy.waitMinutes,12);
  assert.deepEqual(restored.report.inbox,[]);
  assert.deepEqual(makeOperationsReview([later.run],later.journal,restored.next,drift+minute).next,restored.next);
});

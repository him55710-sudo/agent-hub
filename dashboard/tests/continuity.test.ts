import test from "node:test";
import assert from "node:assert/strict";
import { activeContinuitySteps, continuitySteps, quotaRetryAt, recoverContinuity, retryConfirmedQuota } from "../src/lib/continuity";
import { advanceCouncil, advanceTransportHeldContest, continuityArtifact, councilHandoff, councilResult, openMeeting, openScopedFinal, roundSteps, sealed, transportTimeout } from "../src/lib/kirio";
import { contestCanStart } from "../src/lib/contest-desk";
import { activeSteps, type ProjectRun } from "../src/lib/project-plan";

const now = Date.parse("2026-11-28T10:00:00.000Z");

function blockedRun() {
  const run: ProjectRun = {
    id: "run", project: "hub", title: "운영 검증", brief: "공동 목표", context: "", mode: "connected",
    at: new Date(now - 45 * 60_000).toISOString(), paused: false, stages: [],
    council: { track: "operations", continuous: false, allowCode: false, rounds: [], state: "active" },
  };
  openMeeting(run, "roleVote", "이전 회의에서 공개된 자료", 1, undefined, now - 45 * 60_000);
  const round = run.council!.rounds[0];
  const primary = roundSteps(run, round);
  const missing = primary.find(step => step.role === "Cue")!;
  for (const step of primary) {
    Object.assign(step, {
      status: "done", result: "VOTE: YES — PRIVATE " + step.role,
      finished: new Date(now - 1000).toISOString(), androidJobId: step.id,
    });
  }
  Object.assign(missing, { status: "waiting", result: undefined, finished: undefined, started: run.at });
  Object.assign(run.council!, { state: "hold", reason: transportTimeout });
  return { run, round, primary, missing };
}

test("scoped internal review preserves missing agents and requires four real evidence ballots", () => {
  const { run, round, primary, missing } = blockedRun();
  missing.status = "done";
  primary.find(step => step.role === "Vooy")!.status = "waiting";
  round.agenda = "evidence";
  run.council!.internalDraft = true;
  run.contest = {kind:"entry",key:"example",deadline:new Date(now+4e6).toISOString()};
  const final = openScopedFinal(run, round.id, {sourceId:round.id,evidenceIds:["cue","pickle"],
    artifact:"내부 초안 전문",unavailable:{Vooy:"미응답",Instinct:"연결 장애"}}, "검증한 공동 원문", now);
  const voters = roundSteps(run, final);
  assert.deepEqual(voters.map(step=>step.role), ["Cue","Pickle","Dot","Poke"]);
  assert.equal(roundSteps(run, round).find(step=>step.role==="Vooy")?.status, "waiting");
  for (const step of voters) Object.assign(step,{status:"done",result:"VOTE: YES — 안전 규칙 확인\nVERIFIED: 근거가 없으면 숨깁니다."});
  voters[0].result += "\nRISK: 만료된 경로가 공개됩니다.";
  assert.equal(advanceTransportHeldContest(run, now + 1), false);
  assert.equal(run.council!.state, "active");
  const second = structuredClone(run);
  assert.equal(advanceCouncil(run,now+1),true);
  assert.equal(run.council!.state, "hold");
  assert.equal(councilResult(run), undefined);
  const scope = final.scopedFinal!;
  assert.throws(()=>openScopedFinal(run,round.id,scope,"기존 근거",now+2), /새 초안/);
  const newFinal = openScopedFinal(run,round.id,{...scope,artifact:"개정된 내부 초안 전문"},"기존 근거 다시 대조",now+2);
  assert.match(newFinal.material,/만료된 경로가 공개됩니다/);
  assert.doesNotMatch(newFinal.material,/VOTE: YES/);
  assert.equal(final.locked,false);
  for(const step of roundSteps(run,newFinal))
    step.status="done",step.result="VOTE: YES\nVERIFIED: 만료 경로를 숨깁니다.\nRISK: 없음\nPILOT: 현장 검증을 별도로 수행합니다.";
  assert.equal(advanceCouncil(run,now+3),true);
  assert.equal(run.council!.state,"complete");
  roundSteps(second,second.council!.rounds.at(-1)!)[0].result="VOTE: YES\nVERIFIED: 만료된 경로를 숨깁니다.";
  assert.equal(advanceCouncil(second,now+1),true);
  const result = councilResult(second);
  assert.equal(result?.votes.length,4);
  assert.equal(result?.contributions[0].role,"Hub");
  assert.match(result!.vote.outcome!,/Vooy · 미응답/);
  assert.match(result!.vote.outcome!,/찬성 4/);
});

test("a held vote keeps the real request and uses another agent for an independent artifact", () => {
  const { run, round, missing } = blockedRun();
  const id = missing.id;
  assert.equal(recoverContinuity(run, [run], role => role === "Pickle", now), true);
  const [support] = continuitySteps(run, round);
  assert.equal(support.role, "Pickle");
  assert.deepEqual(support.continuity?.missing, ["Cue"]);
  assert.deepEqual(activeSteps(run, now).map(step => step.id), [support.id]);
  assert.equal(sealed(run, support), false);
  assert.equal(roundSteps(run, round).length, 6);
  assert.doesNotMatch(councilHandoff(run, support), /PRIVATE|VOTE: YES/);
  assert.match(councilHandoff(run, support), /공동 목표.*공동 목표/s);
  assert.equal(missing.id, id);
  assert.equal(missing.status, "waiting");
  assert.equal(recoverContinuity(run, [run], () => true, now + 1000), false);

  support.status = "done";
  support.result = "ARTIFACT: 회신 대기 중 작성한 내부 검증 기준과 검증 방법";
  assert.equal(advanceTransportHeldContest(run, now + 2000), false);
  assert.equal(round.locked, undefined);
  assert.equal(recoverContinuity(run, [run], role => role === "Dot", now + 2500), true);
  const review = continuitySteps(run, round)[1];
  assert.equal(review.continuity?.reviewOf, support.id);
  assert.match(councilHandoff(run, review), /작성한 내부 검증 기준/);
  assert.doesNotMatch(councilHandoff(run, review), /PRIVATE|VOTE: YES/);
  Object.assign(missing, { status: "done", result: "VOTE: YES — 검토 완료" });
  assert.equal(advanceTransportHeldContest(run, now + 3000), true);
  assert.equal(round.outcome, "찬성 6 · 반대 0 · 기권 0");
  assert.equal(run.council!.rounds.at(-1)?.agenda, "plans");
});

test("quota and connection failures trigger one peer at a time and stop after two unavailable peers", () => {
  const { run, round, missing } = blockedRun();
  Object.assign(run.council!, { state: "active", reason: undefined });
  round.deadline = now + 2 * 60 * 60_000;
  Object.assign(missing, { quota: true, status: "attention" });
  assert.equal(recoverContinuity(run, [run], role => role === "Pickle", now), true);
  const [first] = continuitySteps(run, round);
  assert.equal(first.continuity?.cause, "사용량 제한");
  first.status = "attention";
  assert.equal(recoverContinuity(run, [run], role => role === "Dot", now + 1000), true);
  const second = continuitySteps(run, round)[1];
  assert.equal(second.role, "Dot");
  assert.equal(recoverContinuity(run, [run], () => true, now + 21 * 60_000), true);
  assert.equal(second.status, "attention");
  assert.equal(recoverContinuity(run, [run], () => true, now + 22 * 60_000), false);
  assert.equal(continuitySteps(run, round).length, 2);
});

test("a verified stop before send lets another peer review rather than consuming a delivery", () => {
  const { run, round } = blockedRun();
  assert.equal(recoverContinuity(run, [run], role => role === "Pickle", now), true);
  const [draft] = continuitySteps(run, round);
  Object.assign(draft, { status: "done", result: "ARTIFACT: A complete private verification checklist." });
  assert.equal(recoverContinuity(run, [run], role => role === "Instinct", now + 1000), true);
  const rejected = continuitySteps(run, round)[1];
  rejected.status = "attention";
  assert.equal(recoverContinuity(run, [run], () => true, now + 2000), false);
  assert.equal(recoverContinuity(run, [run], role => role === "Dot", now + 2000, new Set([rejected.id])), true);
  const review = continuitySteps(run, round)[2];
  assert.equal(review.continuity?.reviewOf, draft.id);
  assert.equal(review.role, "Dot");
  review.status = "attention";
  assert.equal(recoverContinuity(run, [run], () => true, now + 3000, new Set([rejected.id, review.id])), false);
});

test("work begins on independent support before a slow official slot times out", () => {
  const { run, round, missing } = blockedRun();
  Object.assign(run.council!, { state: "active", reason: undefined });
  round.deadline = now + 60 * 60_000;
  missing.started = new Date(now).toISOString();
  assert.equal(recoverContinuity(run, [run], () => true, now + 14 * 60_000), false);
  assert.equal(recoverContinuity(run, [run], () => true, now + 15 * 60_000), true);
  assert.equal(missing.status, "waiting");
  assert.equal(round.deadline, now + 60 * 60_000);
});

test("pause, contest cutoff, and a risk hold each prevent additional requests", () => {
  const { run, round } = blockedRun();
  run.paused = true;
  assert.equal(recoverContinuity(run, [run], () => true, now), false);
  run.paused = false;
  run.council!.reason = "위험·장애 근거 검증 필요";
  assert.equal(recoverContinuity(run, [run], () => true, now), false);
  run.council!.reason = transportTimeout;
  run.contest = { kind: "entry", key: "contest", deadline: new Date(now + 1000).toISOString() };
  assert.equal(recoverContinuity(run, [run], () => true, now), true);
  assert.equal(activeContinuitySteps(run, now + 1000).length, 0);
  assert.equal(continuitySteps(run, round)[0].continuity?.until, now + 1000);
});

test("explicit provider backoff can recover the original slot only once", () => {
  const { run, round, missing } = blockedRun();
  Object.assign(missing, { quota: true, status: "attention" });
  const retry = quotaRetryAt("7200", now);
  assert.equal(quotaRetryAt("garbage", now), now + 60 * 60_000);
  assert.equal(retryConfirmedQuota(run, missing, retry, retry - 1), false);
  assert.equal(retryConfirmedQuota(run, missing, retry, retry), true);
  assert.equal(run.council!.state, "active");
  assert.equal(roundSteps(run, round)[0], missing);
  assert.equal(missing.status, "pending");
  Object.assign(missing, { quota: true, status: "attention" });
  assert.equal(retryConfirmedQuota(run, missing, retry, retry + 1000), false);
});

test("the actual verification format can supply a usable artifact without a draft label", () => {
  const result = "VERIFIED:\n1.\n공식 공고에서 접수 기한과 신청 건수 제한을 확인했습니다.\n" +
    "2. 현장 좌표와 접근성 속성이 없음을 데이터 목록에서 확인했습니다.\nRISK: 실제 우회로 검증은 보류합니다.";
  assert.match(continuityArtifact(result) || "", /접근성 속성/);
  assert.doesNotMatch(continuityArtifact(result) || "", /RISK/);
  assert.equal(continuityArtifact("VERIFIED: 없음. 검증 자료를 아직 확보하지 못했으며 앞으로 시도할 예정입니다. " +
    "확인된 내용과 검토된 원문이 존재하지 않습니다."), undefined);
});

test("an old reply wait releases the capacity for a supported task and leaves its original request in place", () => {
  const { run, round, missing } = blockedRun();
  const target = blockedRun().run;
  target.id = "other";
  assert.equal(recoverContinuity(target, [target], role => role === "Pickle", now), true);
  const [support] = continuitySteps(target, target.council!.rounds.at(-1)!);
  const prior = roundSteps(run, round).find(step => step.role === "Pickle")!;
  Object.assign(run.council!, { state: "active", reason: undefined });
  Object.assign(prior, { status: "waiting", started: new Date(now - 5 * 60_000).toISOString() });
  round.deadline = now + 60 * 60_000;
  assert.equal(contestCanStart(target, support, [run, target], new Set(), now), false);
  prior.started = new Date(now - 16 * 60_000).toISOString();
  assert.equal(contestCanStart(target, support, [run, target], new Set(), now), true);
  assert.equal(prior.status, "waiting");
  assert.equal(missing.status, "waiting");
});

test("a permanently unavailable stage no longer reserves an agent for an unrelated contest", () => {
  const { run, round, missing } = blockedRun();
  const target = {
    ...run, id: "other", contest: { kind: "entry" as const, key: "other", deadline: new Date(now + 2e6).toISOString() },
  };
  const queued = { ...missing, status: "pending" as const, started: undefined };
  Object.assign(run.council!, { state: "active", reason: undefined });
  round.deadline = now + 2e6;
  assert.equal(contestCanStart(target, queued, [run, target], new Set(), now), false);
  Object.assign(missing, { status: "attention", quota: true });
  assert.equal(contestCanStart(target, queued, [run, target], new Set(), now), true);
});

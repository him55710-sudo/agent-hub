import test from "node:test";
import assert from "node:assert/strict";
import {
  advanceCouncil,
  advanceTransportHeldContest,
  applySharedNotionProof,
  ballot,
  councilResult,
  councilHandoff,
  members,
  notionProofTimeout,
  openMeeting,
  planDependencies,
  reopenMeeting,
  proposePlanAmendment,
  proposeRevisionWorkflow,
  resumeContestCouncil,
  recoverPlanVoteWorkflow,
  reconcileBallotFormat,
  roundSteps,
  selectPrivatePokeBallot,
  sealed,
  sharedProofWaiting,
  transportTimeout,
  type Agenda,
} from "../src/lib/kirio";
import { activeSteps, type ProjectRun } from "../src/lib/project-plan";
test("only an enabled project with an approved code proposal starts a Codex handoff",()=>{
  for(const allowCode of [false,true]){
    const run=make("plans");
    run.council!.allowCode=allowCode;
    replies(run,members.map(role=>role==="Dot"?"CODE: 검증 도구 작성":"결과 검토"));
    advanceCouncil(run);
    assert.equal(Boolean(run.council?.code),false);
    replies(run,members.map(()=>"VOTE: YES\n계획 검토"));
    advanceCouncil(run);
    assert.equal(run.council?.code?.state,allowCode?"queued":undefined);
    assert.equal(activeSteps(run).length,allowCode?0:6);
  }
});
function make(agenda: Agenda = "roles", dependencies?: NonNullable<ProjectRun["council"]>["dependencies"]) {
  const run: ProjectRun = {
    id: crypto.randomUUID(),
    title: "test",
    brief: "exact common brief",
    at: new Date().toISOString(),
    mode: "connected",
    project: "hub",
    context: "",
    paused: false,
    stages: [],
    council: {
      rounds: [],
      state: "active",
      continuous: false,
      allowCode: false,
      track: "operations",
      dependencies,
    },
  };
  openMeeting(run, agenda);
  return run;
}

test("a held production project resumes from the saved six role proposals with private proof-gated ballots", () => {
  const now = Date.now(), run = make(), council = run.council!;
  run.contest = { kind: "entry", key: run.id, deadline: new Date(now + 86_400_000).toISOString() };
  const proposals = council.rounds[0];
  replies(run, members.map(role => "ARTIFACT: " + role + "의 역할\nVOTE: NO"));
  proposals.closed = new Date(now).toISOString();
  council.production = true;
  council.allowCode = true;
  openMeeting(run, "work");
  const oldWork = council.rounds.at(-1)!;
  const oldSteps = roundSteps(run, oldWork);
  const done = oldSteps.find(step => step.role === "Vooy")!;
  done.status = "done";
  done.result = "ARTIFACT: 기존 근거표";
  council.state = "hold";
  council.reason = transportTimeout;
  resumeContestCouncil(run, now);
  resumeContestCouncil(run, now);

  assert.equal(council.rounds.length, 3);
  assert.equal(council.internalDraft, true);
  assert.equal(council.production, undefined);
  assert.equal(council.allowCode, false);
  assert.deepEqual(roundSteps(run, oldWork), oldSteps);
  assert.ok(oldWork.closed);
  const vote = council.rounds.at(-1)!;
  assert.equal(vote.agenda, "roleVote");
  assert.deepEqual(roundSteps(run, vote).map(step => step.role), members);
  assert.doesNotMatch(vote.material, /VOTE:/);
  assert.match(vote.material, /Vooy의 역할/);
  assert.equal(activeSteps(run).length, 0);
  const report = members.map(role => role + " · 서비스 원문과 Notion 본문 일치 · actual").join("\n");
  assert.equal(applySharedNotionProof(run, vote, report, now), true);
  assert.equal(activeSteps(run).length, 5);
  assert.ok(roundSteps(run, vote).every(step => councilHandoff(run, step).includes(report)));
  replies(run, members.map(() => "VOTE: YES\n역할 검토"));
  assert.equal(advanceCouncil(run, now), true);
  assert.equal(council.rounds.at(-1)?.agenda, "plans");
  assert.match(councilHandoff(run, activeSteps(run).find(step => step.role === "Vooy")!), /기존 근거표/);
});
test("a late real fifth vote reopens the existing ballot for the remaining private Poke request", () => {
  const now = Date.now(), run = make("roleVote"), council = run.council!;
  run.contest = { kind: "entry", key: run.id, deadline: new Date(now + 86_400_000).toISOString() };
  council.internalDraft = true;
  council.state = "hold";
  council.reason = transportTimeout;
  const round = council.rounds[0];
  round.transportGraceUsed = true;
  round.notionEvidence = members.map(role => role + " · 서비스 원문과 Notion 본문 일치 · archive").join("\n");
  const steps = roundSteps(run, round), ids = steps.map(s => s.id);
  for (const step of steps.filter(s => !["Poke", "Instinct"].includes(s.role))) {
    step.status = "done";
    step.result = "VOTE: YES";
  }
  assert.equal(advanceTransportHeldContest(run, now), false);
  const instinct = steps.find(s => s.role === "Instinct")!;
  instinct.status = "done";
  instinct.result = "VOTE: NO";
  assert.equal(advanceTransportHeldContest(run, now), true);
  assert.equal(council.state, "active");
  assert.deepEqual(roundSteps(run, round).map(s => s.id), ids);
  assert.deepEqual(activeSteps(run).map(s => s.role), ["Poke"]);
});

test("a freshly verified private receiver releases Poke without exposing peers or changing a sent route", () => {
  const run = make("roles"), council = run.council!;
  const source = council.rounds[0];
  source.closed = new Date().toISOString();
  council.sharedEvidenceAfter = source.id;
  openMeeting(run,"roleVote");
  const vote = council.rounds.at(-1)!;
  const poke = roundSteps(run,vote).find(step=>step.role==="Poke")!;
  assert.equal(selectPrivatePokeBallot(run,true),true);
  assert.equal(activeSteps(run).length,0);
  const proof = members.map(role => role + " · 서비스 원문과 Notion 본문 일치 · archive").join("\n");
  assert.equal(applySharedNotionProof(run,vote,proof,Date.now()),true);
  assert.deepEqual(activeSteps(run).map(step=>step.role),members);
  assert.equal(selectPrivatePokeBallot(run,false),true);
  assert.equal(activeSteps(run).some(step=>step.role==="Poke"),false);
  assert.equal(selectPrivatePokeBallot(run,true),true);
  poke.status="waiting";
  poke.started=new Date().toISOString();
  poke.pokeDelivery="accepted";
  assert.equal(selectPrivatePokeBallot(run,false),false);
  assert.equal(poke.pokeReplyChannel,"telegram");
  assert.equal(sealed(run,poke),true);
});

test("a late Notion read restores the same private ballot and gives every service the voting window", () => {
  const run = make();
  const council = run.council!;
  council.sharedEvidenceAfter = council.rounds[0].id;
  openMeeting(run, "roleVote", "same motion", 1, undefined, Date.now() - 31 * 60_000);
  const round = council.rounds.at(-1)!;
  const ids = roundSteps(run, round).map(step => step.id);
  const now = round.deadline + 60_000;
  const report = members.map(role => role + " · 서비스 원문과 Notion 본문 일치 · actual").join("\n");
  assert.equal(activeSteps(run).length, 0);
  assert.equal(advanceCouncil(run, now), true);
  assert.equal(council.reason, notionProofTimeout);
  assert.equal(sharedProofWaiting(run, round, now), true);
  assert.equal(applySharedNotionProof(run, round, report.replace("Vooy · 서비스 원문과 Notion 본문 일치", "Vooy · 미확인"), now), false);
  assert.equal(council.state, "hold");
  assert.equal(applySharedNotionProof(run, round, report, now), true);
  assert.equal(council.state, "active");
  assert.equal(round.deadline, now + 30 * 60_000);
  assert.deepEqual(roundSteps(run, round).map(step => step.id), ids);
  assert.equal(activeSteps(run).length, 5);
  assert.equal(applySharedNotionProof(run, round, report, now), false);
  assert.equal(round.material, "same motion\n\n" + report);
});

test("a proof recovered asynchronously honors pauses, prior dispatch and substantive holds", () => {
  const run = make();
  const council = run.council!;
  council.sharedEvidenceAfter = council.rounds[0].id;
  openMeeting(run, "roleVote");
  const round = council.rounds.at(-1)!;
  const report = members.map(role => role + " · 서비스 원문과 Notion 본문 일치 · actual").join("\n");
  const apply = () => applySharedNotionProof(run, round, report, Date.now());
  council.state = "hold";
  council.reason = transportTimeout; // Old durable holds can recover after upgrade.
  run.paused = true;
  assert.equal(apply(), false);
  run.paused = false;
  const step = roundSteps(run, round)[0];
  step.androidJobId = step.id;
  assert.equal(apply(), false);
  delete step.androidJobId;
  council.reason = "위험·장애 근거 검증 필요";
  assert.equal(apply(), false);
  council.reason = transportTimeout;
  assert.equal(apply(), true);
});
test("annotated verification fields remain usable and annotated risks cannot be ignored",()=>{
 const evidence=make("evidence");evidence.council!.rounds.at(-1)!.retry="planVote";
 replies(evidence,members.map(role=>role==="Vooy"
   ? "VERIFIED (기록 칸은 Hub의 Notion 원본 대조 기준입니다.)\n실제 근거와 대조했습니다."
   : "VERIFIED (해소됨): 실제 근거와 대조했습니다."));advanceCouncil(evidence);
 assert.equal(evidence.council!.rounds.at(-1)!.agenda,"planVote");
 const heading=make("evidence");heading.council!.rounds.at(-1)!.retry="planVote";
 replies(heading,members.map(()=>"VERIFIED (기록 출처는 Hub입니다.)"));advanceCouncil(heading);
 assert.equal(heading.council!.state,"hold");
 const risk=make("roleVote");replies(risk,members.map((_,i)=>"VOTE: YES"+(i===0?"\nRISK (치명적): 원본과 다른 내용입니다.":"")));advanceCouncil(risk);
 assert.equal(risk.council!.rounds.at(-1)!.agenda,"evidence");assert.ok(!risk.council!.rounds[0].locked);
 assert.equal(ballot("VOTE (찬성): YES"),undefined);
});
test("an identical plan revote retains the proposed workflow but never activates it before actual votes",()=>{
 const run=make("planVote"),source=run.council!.rounds[0],graph={Pickle:["Cue" as const],Poke:["Pickle" as const]};
 source.material="same actual proposal";source.revisionDependencies=graph;source.closed=new Date().toISOString();source.outcome="위험 검토";
 openMeeting(run,"planVote","same actual proposal");assert.equal(recoverPlanVoteWorkflow(run),true);
 assert.deepEqual(run.council!.rounds.at(-1)!.revisionDependencies,graph);assert.equal(run.council!.revisionDependencies,undefined);
 replies(run,members.map(()=>"VOTE: YES"));advanceCouncil(run);assert.deepEqual(run.council!.revisionDependencies,graph);
 const changed=make("planVote");changed.council!.rounds[0].revisionDependencies=graph;openMeeting(changed,"planVote","different proposal");assert.equal(recoverPlanVoteWorkflow(changed),false);
});
test("format recovery counts only unambiguous actual votes after every original is matched in Notion",()=>{
 assert.equal(ballot("VOTE: YES. 실제 근거에 찬성합니다."),"YES");assert.equal(ballot("VOTE: YES. or NO"),undefined);
 const run=make("planVote"),r=run.council!.rounds[0];replies(run,members.map(()=>"VOTE: YES. 계획에 찬성합니다."));
 r.closed=new Date().toISOString();r.outcome="표 형식 확인 필요";run.council!.state="hold";
 const report="Hub 재조회\n대상 회차 "+r.id+"\n"+members.map(role=>role+" · 서비스 원문과 Notion 본문 일치 · actual-marker").join("\n");
 assert.equal(reconcileBallotFormat(run,report.replace("Poke · 서비스 원문과 Notion 본문 일치","Poke · 미확인")),false);
 const unsafe=structuredClone(run);unsafe.stages[0].result+="\nRISK: 실제 위험";assert.equal(reconcileBallotFormat(unsafe,report),false);
 assert.equal(reconcileBallotFormat(run,report),true);assert.equal(r.locked,true);assert.equal(r.reconciled!.prior,"표 형식 확인 필요");assert.equal(run.council!.rounds.at(-1)!.agenda,"work");
});
test("a final vote can cite a past objection without overriding its current choice or shared evidence", () => {
 const run = make("revise"), council = run.council!;
 council.sharedEvidenceAfter = council.rounds[0].id;
 openMeeting(run,"finalVote");
 const vote = council.rounds.at(-1)!;
 const proof = (id: string) => "Hub 원본 대조\n대상 회차 " + id + "\n" +
   members.map(role => role + " · 서비스 원문과 Notion 본문 일치 · 원문 표지").join("\n");
 vote.notionEvidence = proof(council.rounds[0].id);
 const actualVote = "VOTE: YES. 지난 회차의 두 NO 사유가 이번 자료로 풀렸습니다.\n" +
   "BLOCK: 제 Notion 연결은 아직 막혀 있습니다. 위 기록 확인은 Hub 보고에만 근거합니다.";
 replies(run, members.map(role => role === "Vooy" ? actualVote : "VOTE: YES. 이전 NO 사유가 해소됐습니다."));
 vote.closed = new Date().toISOString();
 vote.outcome = "표 형식 확인 필요";
 council.state = "hold";
 assert.equal(ballot("VOTE: YES. 이전 NO 사유가 남아 제 이번 선택은 NO입니다."),undefined);
 const incomplete = structuredClone(run);
 incomplete.council!.rounds.at(-1)!.notionEvidence = proof(council.rounds[0].id).split("\n").slice(0,-1).join("\n");
 assert.equal(reconcileBallotFormat(incomplete,proof(vote.id)),false);
 const blocked = structuredClone(run);
 roundSteps(blocked,vote)[0].result += "\nRISK: 실제 기록 내용이 불일치합니다.";
 assert.equal(reconcileBallotFormat(blocked,proof(vote.id)),false);
 assert.equal(reconcileBallotFormat(run,proof(vote.id)),true);
 assert.equal(council.state,"complete");
 assert.equal(vote.outcome,"찬성 6 · 반대 0 · 기권 0");
 assert.equal(roundSteps(run,vote).find(step => step.role === "Vooy")?.result,actualVote);
});
test("the Korean labels advertised in the ballot prompt map only to their matching vote", () => {
  assert.equal(ballot("VOTE: YES(찬성)"), "YES");
  assert.equal(ballot("VOTE: NO (반대) — 근거가 부족합니다."), "NO");
  assert.equal(ballot("VOTE: ABSTAIN(기권)"), "ABSTAIN");
  assert.equal(ballot("VOTE: YES(반대)"), undefined);
  assert.equal(ballot("VOTE: YES(찬성) — or NO"), undefined);
  assert.equal(ballot("ARTIFACT: VOTE: NO — 근거가 부족합니다."), "NO");
  assert.equal(ballot("ARTIFACT: VOTE: NO\nVOTE: YES"), undefined);
});
test("a service's explicit personal access note does not override verified shared evidence or an actual risk", () => {
  const run = make();
  run.council!.sharedEvidenceAfter = run.council!.rounds[0].id;
  openMeeting(run, "finalVote");
  const round = run.council!.rounds.at(-1)!;
  round.notionEvidence = members.map(role => role + " · 서비스 원문과 Notion 본문 일치 · 표지").join("\n");
  const note = "BLOCK: 제 Notion 연결은 아직 막혀 있습니다. 위 기록 확인은 Hub 보고에만 근거합니다. 현재 안건을 막는 구체적 위험은 확인하지 못했습니다.";
  replies(run, members.map(role => "VOTE: YES\nVERIFIED: 원문 대조 완료" + (role === "Vooy" ? "\n" + note : "")));
  const incomplete = structuredClone(run), unsafe = structuredClone(run), unspecified = structuredClone(run);
  incomplete.council!.rounds.at(-1)!.notionEvidence = round.notionEvidence.split("\n").slice(0, 5).join("\n");
  roundSteps(unsafe, round)[0].result += "\nRISK: 실제 변경 자료가 불일치합니다.";
  const noteStep = roundSteps(unspecified, round).find(step => step.role === "Vooy")!;
  noteStep.result = noteStep.result?.replace(" 현재 안건을 막는 구체적 위험은 확인하지 못했습니다.", " 지금 대조할 원본의 내용도 불일치합니다.");
  for (const blocked of [incomplete, unsafe, unspecified]) {
    advanceCouncil(blocked);
    assert.equal(blocked.council!.rounds.at(-1)!.agenda, "evidence");
    assert.equal(blocked.council!.rounds[1].locked, false);
  }
  advanceCouncil(run);
  assert.equal(run.council!.state, "complete");
  assert.equal(round.outcome, "찬성 6 · 반대 0 · 기권 0");
  assert.ok(roundSteps(run, round).find(step => step.role === "Vooy")!.result!.includes(note));
});
test("a resolved and recorded final review carries genuine confirmations to a new independent ballot", () => {
  const run = make("revise"), council = run.council!, revision = council.rounds[0];
  revision.closed = new Date().toISOString();
  council.sharedEvidenceAfter = revision.id;
  openMeeting(run, "finalVote", "same project artifact");
  const previous = council.rounds.at(-1)!;
  replies(run, members.map(role => role === "Cue" ? "VOTE: NO\nBLOCK: handoff verdict not recorded" : "VOTE: YES"));
  advanceCouncil(run);
  const review = council.rounds.at(-1)!;
  review.notionEvidence = members.map(role => role + " · 서비스 원문과 Notion 본문 일치 · 표지").join("\n");
  replies(run, members.map(role => role === "Poke"
    ? "ARTIFACT: Actual request and archived body were linked.\nVERIFIED: The real handoff passed for the same request.\nRISK: 없음. 해소되지 않은 critical 위험은 없습니다. 다만 사람 대상 사용성 시험이 남아 있어 이를 사용성 근거로 과장하지 않습니다."
    : "VERIFIED: Checked actual source."));
  const unresolved = structuredClone(run);
  roundSteps(unresolved, review)[0].result += "\nRISK: a substantive blocker remains";
  advanceCouncil(unresolved);
  assert.equal(unresolved.council!.rounds.at(-1)!.agenda, "revise");
  advanceCouncil(run);
  const next = council.rounds.at(-1)!;
  assert.equal(next.agenda, "finalVote");
  assert.equal(next.sourceId, review.id);
  assert.match(next.material, /Poke\nActual request and archived body were linked\.\nThe real handoff passed for the same request/);
  assert.doesNotMatch(next.material, /VOTE: NO/);
  assert.equal(previous.locked, false);
  assert.ok(roundSteps(run, next).every(step => step.status === "pending"));
});
test("Notion-verified original ballots can replace an undispatched format review", () => {
  const run = make("improveVote");
  const vote = run.council!.rounds[0];
  replies(run, members.map((_, i) => i === 0 ? "VOTE: YES(찬성)" : "VOTE: YES"));
  vote.closed = new Date().toISOString();
  vote.outcome = "표 형식 확인 필요";
  openMeeting(run, "evidence", "", 2, "improveVote");
  const evidence = run.council!.rounds.at(-1)!;
  const report = "Hub 재조회\n대상 회차 " + vote.id + "\n" +
    members.map(role => role + " · 서비스 원문과 Notion 본문 일치 · original").join("\n");
  const alreadySent = structuredClone(run);
  roundSteps(alreadySent, evidence)[0].started = new Date().toISOString();
  assert.equal(reconcileBallotFormat(alreadySent, report), false);
  assert.equal(reconcileBallotFormat(run, report.replace(vote.id, evidence.id)), false);

  const originals = roundSteps(run, vote).map(step => step.result);
  assert.equal(reconcileBallotFormat(run, report), true);
  assert.deepEqual(roundSteps(run, vote).map(step => step.result), originals);
  assert.equal(vote.reconciled!.skippedEvidenceId, evidence.id);
  assert.equal(vote.locked, true);
  assert.equal(run.council!.rounds.at(-1)!.agenda, "revise");
  assert.ok(!run.stages.some(step => step.roundId === evidence.id));
});
function replies(run: ProjectRun, values: string[]) {
  const round = run.council!.rounds.at(-1)!;
  roundSteps(run, round).forEach((s, i) => {
    s.status = "done";
    s.result = values[i];
  });
}
test("a held project can propose changed acceptance criteria but must obtain new independent plan votes",()=>{
  const run=make("roles"),c=run.council!;
  replies(run,members.map(role=>role+" original role"));advanceCouncil(run);
  replies(run,members.map(()=>"VOTE: YES"));advanceCouncil(run);
  replies(run,members.map(()=>"AFTER: NONE\noriginal human test required"));advanceCouncil(run);
  const original=c.rounds.at(-1)!;
  replies(run,members.map(()=>"VOTE: YES"));advanceCouncil(run);
  const previousVotes=roundSteps(run,original).map(s=>s.result);
  c.rounds.at(-1)!.closed=new Date().toISOString();c.state="hold";
  proposePlanAmendment(run,"Propose an automated check. Keep the human test unperformed.");
  const proposal=c.rounds.at(-1)!;
  assert.equal(proposal.agenda,"plans");
  assert.equal(proposal.amendment?.ballotId,original.id);
  assert.equal(original.locked,true);
  assert.deepEqual(roundSteps(run,original).map(s=>s.result),previousVotes);
  assert.match(councilHandoff(run,roundSteps(run,proposal)[0]),/아직 승인되지/);
  replies(run,members.map(()=>"AFTER: NONE\nautomated test; no human test claimed"));advanceCouncil(run);
  const ballotRound=c.rounds.at(-1)!;
  assert.equal(ballotRound.agenda,"planVote");
  assert.equal(c.state,"active");
  replies(run,members.map(()=>"VOTE: NO"));advanceCouncil(run);
  assert.notEqual(c.rounds.at(-1)!.agenda,"work");
});
test("unapproved plan changes reach independent voting without treating approval wait as task completion",()=>{
  const run=make("plans"),c=run.council!,round=c.rounds.at(-1)!;
  c.sharedEvidenceAfter=round.id;
  round.amendment={ballotId:"old vote",agenda:"planVote",proposalId:"old plan"};
  replies(run,members.map(()=>"AFTER: NONE\nProposal only\nRISK: do not confuse AI review with a human test\nBLOCK: approval needed before execution"));
  advanceCouncil(run);
  const vote=c.rounds.at(-1)!;
  assert.equal(vote.agenda,"planVote");
  assert.equal(vote.remedyVote,true);
  assert.equal(round.locked,false);
  assert.equal(c.state,"active");
  replies(run,members.map((_,i)=>i===0?"VOTE: NO\nRISK: criterion change unsafe":"VOTE: YES"));
  advanceCouncil(run);
  assert.notEqual(c.state,"complete");
  assert.notEqual(c.rounds.at(-1)!.agenda,"work");
});
test("revision handoff respects approved peer dependencies and supplies actual current results",()=>{
  const run=make("revise",{Pickle:["Cue"],Poke:["Pickle"]}),c=run.council!;
  const round=c.rounds.at(-1)!,steps=roundSteps(run,round);
  assert.ok(!activeSteps(run).some(s=>s.role==="Pickle"||s.role==="Poke"));
  Object.assign(steps.find(s=>s.role==="Cue")!,{status:"done",result:"ARTIFACT: exact updated draft"});
  assert.ok(activeSteps(run).some(s=>s.role==="Pickle"));
  assert.ok(!activeSteps(run).some(s=>s.role==="Poke"));
  assert.match(councilHandoff(run,steps.find(s=>s.role==="Pickle")!),/exact updated draft/);
});
test("a revision workflow stays a proposal until six actual plan ballots are collected and approved",()=>{
 const run=make("plans"),c=run.council!,round=c.rounds.at(-1)!;
 c.sharedEvidenceAfter=round.id;round.amendment={ballotId:"old vote",agenda:"planVote",proposalId:"old plan"};
 assert.throws(()=>proposeRevisionWorkflow(run,{Cue:["Pickle"],Pickle:["Cue"]}),/순환/);
 const graph={Pickle:["Cue"],Poke:["Pickle"]};proposeRevisionWorkflow(run,graph);
 assert.equal(c.revisionDependencies,undefined);
 replies(run,members.map(()=>"AFTER: NONE\nARTIFACT: proposed plan"));advanceCouncil(run);
 assert.equal(c.rounds.at(-1)!.agenda,"planVote");assert.equal(c.revisionDependencies,undefined);
 assert.match(c.rounds.at(-1)!.material,/개선 실행 순서 제안/);
 replies(run,members.map(()=>"VOTE: YES"));advanceCouncil(run);
 assert.deepEqual(c.revisionDependencies,graph);
 openMeeting(run,"revise");
 assert.ok(!activeSteps(run).some(s=>s.role==="Pickle"||s.role==="Poke"));
 const cue=roundSteps(run,c.rounds.at(-1)!).find(s=>s.role==="Cue")!;
 cue.status="done";cue.result="ARTIFACT: exact final version";
 assert.ok(activeSteps(run).some(s=>s.role==="Pickle"));
 assert.match(councilHandoff(run,activeSteps(run).find(s=>s.role==="Pickle")!),/exact final version/);
});
test("independent submissions never leak an earlier ballot or invent an abstention", () => {
  const run = make("roleVote");
  const first = run.stages[0],
    second = run.stages[1];
  first.status = "done";
  first.result = "VOTE: NO\nprivate reason";
  assert.equal(sealed(run, first), true);
  assert.ok(!councilHandoff(run, second).includes("private reason"));
  assert.ok(!activeSteps(run).some((s) => s.role === "Poke"));
  assert.equal(advanceCouncil(run), false);
  assert.equal(advanceCouncil(run, run.council!.rounds[0].deadline + 1), true);
  assert.equal(run.council!.state, "hold");
  assert.equal(second.status, "pending");
});
test("ties and a single substantiated risk trigger evidence collection", () => {
  for (const votes of [
    ["YES", "YES", "YES", "NO", "NO", "NO"],
    ["YES", "YES", "YES", "YES", "YES", "NO\nRISK: test failed"],
  ]) {
    const run = make("roleVote");
    replies(
      run,
      votes.map((v) => "VOTE: " + v),
    );
    advanceCouncil(run);
    assert.equal(run.council!.rounds.at(-1)?.agenda, "evidence");
    assert.equal(run.council!.rounds[0].locked, false);
  }
  assert.equal(ballot("VOTE: YES\nVOTE: NO"), undefined);
});
test("a bounded full decision cycle preserves six original authors through final validation", () => {
  const run = make();
  for (const agenda of [
    "roles",
    "roleVote",
    "plans",
    "planVote",
    "work",
    "review",
    "improveVote",
    "revise",
    "finalVote",
  ]) {
    assert.equal(run.council!.rounds.at(-1)!.agenda, agenda);
    const result = agenda.endsWith("Vote")
      ? "VOTE: YES\nreviewed"
      : agenda === "work" || agenda === "revise"
        ? "ARTIFACT: accepted item"
        : "my independent contribution";
    replies(
      run,
      members.map((role) => result + " · " + role),
    );
    advanceCouncil(run);
  }
  assert.equal(run.council!.state, "complete");
  assert.equal(run.council!.rounds.filter((r) => r.locked).length, 4);
  assert.equal(run.stages.length, 54);
  assert.deepEqual(councilResult(run)?.contributions.map(c => c.role), members);
  assert.ok(councilResult(run)?.votes.every(v => v.choice === "YES"));
});
test("an unverified assertion cannot clear a risk gate", () => {
  const run = make("roleVote");
  replies(
    run,
    members.map(
      (_, i) => "VOTE: YES" + (i === 5 ? "\nRISK: checksum differs" : ""),
    ),
  );
  advanceCouncil(run);
  replies(
    run,
    members.map(() => "okay"),
  );
  advanceCouncil(run);
  assert.equal(run.council!.state, "hold");
  assert.equal(
    run.council!.rounds.some((r) => r.locked),
    false,
  );
});
test("an explicit empty risk is distinct from a minority objection on a second line", () => {
  const clear = make();
  replies(
    clear,
    members.map(() => "제안\nRISK: 없음. 이번 범위에서 발견하지 못했습니다."),
  );
  advanceCouncil(clear);
  assert.equal(clear.council!.rounds.at(-1)?.agenda, "roleVote");
  const empty = make();
  replies(empty, members.map(() => "제안\nRISK: \nBLOCK: "));
  advanceCouncil(empty);
  assert.equal(empty.council!.rounds.at(-1)?.agenda, "roleVote");
  for (const line of [
    "RISK: 없음. 다만 기록이 사라졌습니다.",
    "RISK: 없음\nRISK: 기록이 누락됐습니다.",
    "RISK: 없음\n기록이 누락됐습니다.",
  ]) {
    const run = make();
    replies(
      run,
      members.map((_, i) => (i === 0 ? line : "제안")),
    );
    advanceCouncil(run);
    assert.equal(run.council!.rounds.at(-1)?.agenda, "evidence");
  }
});
test("a repeated shared role ballot carries the six independent verification results", () => {
  const run = make();
  const council = run.council!;
  council.sharedEvidenceAfter = council.rounds[0].id;
  replies(run, members.map(role => `${role} 역할 제안`));
  advanceCouncil(run);
  const first = council.rounds.at(-1)!;
  first.notionEvidence = members.map(role => `${role} · 서비스 원문과 Notion 본문 일치 · proposal`).join("\n");
  replies(run, members.map(role => role === "Cue" ? "VOTE: YES\nBLOCK: 제출 요건 원문을 확인해야 합니다." : "VOTE: YES"));
  advanceCouncil(run);
  const evidence = council.rounds.at(-1)!;
  assert.equal(evidence.agenda, "evidence");
  evidence.notionEvidence = members.map(role => `${role} · 서비스 원문과 Notion 본문 일치 · original-vote`).join("\n");
  replies(run, members.map(role => `VERIFIED: ${role}의 제출 요건 확인 결과\nRISK:\nBLOCK:`));
  advanceCouncil(run);
  const repeated = council.rounds.at(-1)!;
  assert.equal(repeated.agenda, "roleVote");
  assert.equal(repeated.sourceId, evidence.id);
  assert.ok(!repeated.locked);
  for (const role of members) assert.match(repeated.material, new RegExp(`${role}의 제출 요건 확인 결과`));
  assert.doesNotMatch(repeated.material, /VOTE: YES/);
});
test("an agent waits for its promised prerequisite and receives the real artifact", () => {
  const run = make("work", { Dot: ["Vooy"] });
  const dot = run.stages.find((s) => s.role === "Dot")!,
    vooy = run.stages.find((s) => s.role === "Vooy")!;
  assert.ok(!activeSteps(run).includes(dot));
  vooy.status = "done";
  vooy.result = "ARTIFACT: source table";
  assert.ok(activeSteps(run).includes(dot));
  assert.match(councilHandoff(run, dot), /source table/);
  dot.result = "AFTER: Vooy (초안을 받아 검증합니다.)";
  assert.deepEqual(planDependencies(run.stages), { Dot: ["Vooy"] });
  dot.result = "AFTER: Vooy";
  vooy.result = "AFTER: Dot";
  assert.throws(() => planDependencies(run.stages), /순환/);
});
test("a locked decision can be selected for re-evaluation only with new evidence", () => {
  const run = make("planVote");
  replies(
    run,
    members.map(() => "VOTE: YES"),
  );
  advanceCouncil(run);
  const decision = run.council!.rounds[0];
  assert.equal(decision.locked, true);
  assert.throws(() => reopenMeeting(run, "source 2", decision.id));
  const work = run.council!.rounds.at(-1)!;
  work.closed = new Date().toISOString();
  run.council!.state = "hold";
  reopenMeeting(run, "source 2", decision.id);
  const validation = run.council!.rounds.at(-1)!;
  assert.equal(validation.sourceId, decision.id);
  assert.equal(validation.retry, "planVote");
  assert.equal(decision.locked, true);
  validation.closed = new Date().toISOString();
  run.council!.state = "hold";
  assert.throws(() => reopenMeeting(run, "source 2", decision.id), /이미/);
});

test("verified role proposals go to a new private ballot with their original authors", () => {
  const run = make();
  replies(run, members.map(role => role + " role" + (role === "Vooy" ? "\nRISK: Missing record" : "")));
  advanceCouncil(run);
  const review = run.council!.rounds.at(-1)!;
  run.council!.sharedEvidenceAfter = review.id;
  replies(run, members.map(() => "**VERIFIED:** Checked the restored source."));
  advanceCouncil(run);
  const vote = run.council!.rounds.at(-1)!;
  assert.equal(vote.agenda, "roleVote");
  assert.ok(members.every(role => vote.material.includes(role + " role")));
  assert.match(councilHandoff(run, roundSteps(run, vote)[0]), /공동 증거/);
  assert.ok(roundSteps(run, vote).every(step => step.status === "pending"));
  assert.equal(ballot("- **VOTE:** NO"), "NO");
  assert.equal(ballot("VOTE: YES — 여섯 역할이 서로 보완됩니다."), "YES");
  assert.equal(ballot("VOTE: YES 역할이 서로 보완되어 찬성합니다."), "YES");
  assert.equal(ballot("VOTE: YES 근거가 부족해 반대합니다."), undefined);
  assert.equal(ballot("VOTE: YES 근거는 충분하지만 NO입니다."), undefined);
  assert.equal(ballot("VOTE: NO — 현재 근거가 부족합니다."), "NO");
  assert.equal(ballot("VOTE: YES — or NO"), undefined);
  assert.equal(ballot("VOTE: YES\n- **VOTE:** NO"), undefined);
});

test("a formatting-only hold counts the original ballots after independent evidence review", () => {
  const run = make("roleVote"), council = run.council!, vote = council.rounds[0];
  replies(run, members.map((_,i) => i === 4 ? "VOTE: NO — dissent" : "VOTE: YES"));
  vote.closed = new Date().toISOString();
  vote.outcome = "표 형식 확인 필요";
  council.sharedEvidenceAfter = vote.id;
  openMeeting(run, "evidence", "", 2, "roleVote");
  const evidence = council.rounds.at(-1)!;
  evidence.notionEvidence = members.map(role => "\n" + role + " · 서비스 원문과 Notion 본문 일치 · 표지").join("");
  replies(run, members.map(() => "VERIFIED: source matches"));
  advanceCouncil(run);
  assert.equal(vote.outcome, "찬성 5 · 반대 1 · 기권 0");
  assert.equal(vote.reconciled?.evidenceId, evidence.id);
  assert.equal(vote.locked, true);
  assert.equal(council.rounds.at(-1)?.agenda, "plans");
  assert.equal(council.rounds.filter(r => r.agenda === "roleVote").length, 1);
});

test("a verified cyclic draft returns to planning and preserves the objectors' verification gate", () => {
  const run = make("plans"), c = run.council!, original = c.rounds[0];
  c.sharedEvidenceAfter = original.id;
  replies(run, members.map(r => r === "Cue" ? "AFTER: Pickle — final integration" : r === "Pickle" ? "AFTER: Cue (draft)" : "AFTER: NONE"));
  advanceCouncil(run);
  assert.match(original.outcome!, /순환/);
  replies(run, members.map((_,i) => "VERIFIED: cycle confirmed" + (i === 0 ? "\nRISK: cannot start" : "")));
  advanceCouncil(run);
  const repair = c.rounds.at(-1)!;
  assert.equal(repair.agenda, "plans");
  assert.equal(repair.pendingFindings?.Cue,"RISK: cannot start");
  replies(run, members.map((_,i) => "AFTER: NONE"+(i === 0 ? "\nVERIFIED: first draft can start alone" : "")));
  advanceCouncil(run);
  assert.equal(c.rounds.at(-1)?.agenda, "planVote");
  assert.match(c.rounds.at(-1)!.material,/cannot start/);
});

test("a critical minority at a ballot can trigger a revised proposal without changing its vote", () => {
  for (const [proposal,decision] of [["plans","planVote"],["revise","finalVote"]] as const) {
    const run = make(proposal), c = run.council!;
    c.sharedEvidenceAfter = c.rounds[0].id;
    replies(run,members.map(() => proposal === "plans" ? "AFTER: NONE" : "ARTIFACT: draft"));
    advanceCouncil(run);
    const original = c.rounds.at(-1)!;
    assert.equal(original.agenda,decision);
    replies(run,members.map(role => role === "Dot" ? "VOTE: NO\nRISK: conflicting completion rules" : "VOTE: YES"));
    advanceCouncil(run);
    replies(run,members.map(() => "VERIFIED: separate the conflicting gates"));
    advanceCouncil(run);
    const amended = c.rounds.at(-1)!;
    assert.equal(amended.agenda,proposal);
    assert.equal(amended.amendment?.ballotId,original.id);
    assert.equal(original.locked,false);
    assert.equal(ballot(roundSteps(run,original).find(s => s.role === "Dot")!.result),"NO");
    assert.match(councilHandoff(run,roundSteps(run,amended)[0]),/conflicting completion rules/);
  }
});

test("a multiline artifact is kept intact and a multiline critical finding still holds a ballot",()=>{
  const run=make("revise");
  replies(run,members.map(()=>"ARTIFACT:\n\n점검 문장\n\n[가상 점검 상황]\n사례 설명"));
  advanceCouncil(run);
  assert.equal(run.council!.rounds.at(-1)!.agenda,"finalVote");
  replies(run,members.map(()=>"VOTE: YES"));
  advanceCouncil(run);
  assert.match(councilResult(run)!.contributions[0].item!,/사례 설명/);
  const atRisk=make("roleVote");
  replies(atRisk,members.map((_,i)=>i===1?"VOTE: YES\nRISK:\n원문이 누락되었습니다.":"VOTE: YES"));
  advanceCouncil(atRisk);
  assert.equal(atRisk.council!.rounds.at(-1)!.agenda,"evidence");
});

test("an actual draft with a peer dependency reaches review and cannot pass while its finding is unresolved",()=>{
  const run=make("work"),c=run.council!;
  c.sharedEvidenceAfter=c.rounds[0].id;
  replies(run,members.map(role=>"ARTIFACT: "+role+" draft"+(role==="Vooy"?"\nBLOCK: need Cue's draft":"")));
  advanceCouncil(run);
  const review=c.rounds.at(-1)!;
  assert.equal(review.agenda,"review");
  assert.match(councilHandoff(run,roundSteps(run,review)[2]),/Cue draft/);
  replies(run,members.map(()=>"review comment"));
  advanceCouncil(run);
  assert.equal(c.rounds.at(-1)!.agenda,"improveVote");
  assert.equal(c.rounds.some(r=>r.locked),false);
  replies(run,members.map(()=>"VOTE: YES"));
  advanceCouncil(run);
  assert.equal(c.rounds.at(-1)!.agenda,"revise");
  replies(run,members.map(()=>"ARTIFACT: revised item"));
  advanceCouncil(run);
  assert.equal(c.rounds.at(-1)!.agenda,"finalVote");
  replies(run,members.map(()=>"VOTE: YES"));
  advanceCouncil(run);
  assert.equal(c.rounds.at(-1)!.agenda,"evidence");
  assert.notEqual(c.state,"complete");
});

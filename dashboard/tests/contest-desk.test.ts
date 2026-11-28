import test from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {nextNoon,contestTick,contestCanStart,contestDeadline,contestDispatchRank,selectedEntries,priority,readDesk,editDesk,approveSubmission,requestDailyScan,type ContestJob} from "../src/lib/contest-desk";
import {submissionReceipt} from "../src/lib/contest-status";
import {writeTeamJson} from "../src/lib/team-feed";
import {readRuns} from "../src/lib/project-store";
import {canCarryInstinctMail,canContinueTeamInstinctByMail,canUseMailForInstinctDraft,reconcileHeldContestReceipts,resumeHeldInstinctVote} from "../src/lib/project-engine";
import {advanceCouncil,councilHandoff,councilResult,members,openMeeting,recoverContestRound,startContestProduction,transportTimeout} from "../src/lib/kirio";
import {activeSteps,type ProjectRun,type Step} from "../src/lib/project-plan";
import type {ActiveRole} from "../src/lib/operating-guide";
import {egoExistingDraft,type BrowserJob} from "../src/lib/browser-bridge";
import {usesBrowserProjectStep} from "../src/lib/project-browser";
import {detachedMailReply} from "../src/lib/project-mail";
import {sealedMail} from "../src/lib/team-inbox";
import {INSTINCT_EMAIL} from "../src/lib/team-channels";
import {activityArchiveContent, collectActivity} from "../src/lib/agent-activity";
import {activityReplyProof} from "../src/lib/kirio-notion-proof";

const noon=new Date("2026-11-27T03:00:00Z");
const example={url:"https://contest.example/enter?utm_source=index",title:"슬로건 공모",eligible:true,reason:"온라인 제작과 제출을 허용",deadline:"2026-12-01T12:00+09:00",hours:6,merit:4};

test("production resumes a held contest, tolerates late planning and requires two real submission checks",()=>{
 const r=run("contest",[],{kind:"entry",key:"contest",deadline:example.deadline});
 r.council={track:"contest",state:"active",rounds:[],continuous:false,allowCode:false};
 openMeeting(r,"roles","",1,undefined,+noon);
 const prior=r.stages[0];
 prior.status="done";prior.result="기존 확인 원문";
 r.council.state="hold";
 assert.ok(startContestProduction(r,+noon));
 const steps=()=>r.stages.filter(s=>s.roundId===r.council!.rounds.at(-1)!.id);
 const current=()=>r.council!.rounds.at(-1)!;
 assert.match(current().material,/기존 확인 원문/);
 assert.equal(r.stages[0],prior);
 assert.deepEqual(steps().map(s=>s.role),["Dot","Instinct","Vooy","Poke"]);
 assert.ok(!advanceCouncil(r,current().deadline-1));
 assert.ok(advanceCouncil(r,current().deadline));
 assert.equal(current().agenda,"work");
 steps()[0].status="done";steps()[0].result="ARTIFACT: 실제 공모 초안\nBLOCK: 접수 서명 확인 필요";
 assert.ok(advanceCouncil(r,current().deadline));
 assert.equal(current().agenda,"review");
 assert.deepEqual(steps().map(s=>s.role),["Vooy","Poke"]);
 assert.match(councilHandoff(r,steps()[0]),/Dot · ARTIFACT: 실제 공모 초안/);
 steps()[0].status="done";steps()[0].result="REVIEW: Dot 초안의 확인 시각은 ISO 형식으로 기록하세요.";
 assert.ok(advanceCouncil(r,current().deadline));
 assert.equal(current().agenda,"revise");
 assert.match(councilHandoff(r,steps()[0]),/Vooy · REVIEW: Dot 초안의 확인 시각은 ISO 형식으로 기록하세요/);
 assert.doesNotMatch(current().material,/Poke · REVIEW:/);
 steps()[0].status="done";steps()[0].result="ARTIFACT: 수정된 공모 초안과 ISO 확인 시각";
 assert.ok(advanceCouncil(r,current().deadline));
 assert.equal(current().agenda,"finalVote");
 assert.match(councilHandoff(r,steps()[0]),/수정된 공모 초안과 ISO 확인 시각/);
 assert.deepEqual(steps().map(s=>s.role),["Cue","Pickle"]);
 for(const step of steps()){step.status="done";step.result="VOTE: YES\nVERIFIED: 실제 제출 조건과 산출물 대조";}
 assert.ok(advanceCouncil(r,+noon+3*3600000));
 assert.equal(councilResult(r)?.contributions[0].role,"Dot");
 assert.match(councilResult(r)!.contributions[0].item!,/수정된 공모 초안/);
 assert.deepEqual(councilResult(r)?.votes.map(v=>v.role),["Cue","Pickle"]);
});

test("a timed-out contest gets one recovery without changing request IDs, and quota or owner holds stay held",()=>{
 const r=run("contest",members,{kind:"entry",key:"contest",deadline:example.deadline});
 r.council={track:"contest",state:"active",rounds:[],continuous:false,allowCode:false};
 openMeeting(r,"roles","",1,undefined,+noon);
 const round=r.council.rounds[0],step=r.stages.find(s=>s.roundId===round.id)!;
 step.status="waiting";step.started=noon.toISOString();step.androidJobId=step.id;
 const id=step.id;
 r.council.state="hold";r.council.reason=transportTimeout;
 step.quota=true;assert.equal(recoverContestRound(r,+noon),false);
 step.quota=false;r.paused=true;assert.equal(recoverContestRound(r,+noon),false);
 r.paused=false;assert.equal(recoverContestRound(r,+noon),true);
 assert.equal(r.council.state,"active");assert.equal(step.androidJobId,id);
 assert.equal(round.deadline,+noon+60*60_000);
 r.council.state="hold";r.council.reason=transportTimeout;
 assert.equal(recoverContestRound(r,+noon+60*60_000),false);
});

test("only the confirmed pending Instinct request can switch an open private ballot to mail",()=>{
 const dir=mkdtempSync(join(tmpdir(),"held-contest-"));
 try {
  const r=run("contest",members,{kind:"entry",key:"contest",deadline:example.deadline});
  const c:NonNullable<ProjectRun["council"]>=r.council={track:"contest",state:"active",rounds:[],continuous:false,allowCode:false};
  openMeeting(r,"roles","",1,undefined,+noon);
  const anchor=r.council.rounds[0];
  anchor.closed=noon.toISOString();r.council.sharedEvidenceAfter=anchor.id;
  openMeeting(r,"roleVote","original ballot material",1,undefined,+noon);
  const round=r.council.rounds.at(-1)!;
  round.notionEvidence=members.map(role=>role+" · 서비스 원문과 Notion 본문 일치 · fixture").join("\n");
  const steps=r.stages.filter(step=>step.roundId===round.id);
  for(const step of steps){step.status="done";step.result="VOTE: YES";}
  const missed=steps.find(step=>step.role==="Instinct")!;
  Object.assign(missed,{status:"waiting",result:undefined,started:noon.toISOString(),browserJobId:missed.id,transport:"browser"});
  r.council.state="hold";r.council.reason=transportTimeout;round.transportGraceUsed=true;
  const job:BrowserJob={id:missed.id,role:"Instinct",state:"uncertain",target:"https://web.whatsapp.com/",body:"original private request",at:noon.toISOString(),origin:{runId:r.id,stepId:missed.id,title:r.title}};
  const now=round.deadline+1;
  assert.equal(resumeHeldInstinctVote(r,[job],now),false);
  job.providerPending={body:job.body,at:job.at,messageId:"outbox-row",url:job.target};
  assert.equal(resumeHeldInstinctVote(r,[{...job,origin:{...job.origin,runId:"other"}}],now),false);
  assert.equal(resumeHeldInstinctVote(r,[job],now),true);
  assert.equal(c.state,"active");assert.equal(c.rounds.at(-1),round);
  assert.equal(round.material,"original ballot material");assert.equal(missed.browserJobId,job.id);
  assert.equal(usesBrowserProjectStep(dir,r,missed),false);
  assert.equal(steps.filter(step=>step.status==="done").length,5);
  assert.equal(resumeHeldInstinctVote(r,[job],now),false);
  const sentAt=new Date(now).toISOString(), replyAt=new Date(now+3000).toISOString();
  const incoming=`[FROM:Instinct]\nAH-DONE ${missed.id} Instinct\nVOTE: YES\nAH-END`;
  const direct={id:"response",at:replyAt,from:INSTINCT_EMAIL,sent:false,body:incoming,bodyAvailable:true};
  missed.started=sentAt;
  const detached=detachedMailReply(missed,INSTINCT_EMAIL,[
   {threadId:"wrong-sender",messages:[{...direct,from:"other@example.test"}]},
   {threadId:"wrong-request",messages:[{...direct,body:incoming.replace(missed.id,"different-request")}]},
   {threadId:"old-reply",messages:[{...direct,at:noon.toISOString()}]},
   {threadId:"actual-detached-thread",messages:[direct]},
  ]);
  assert.equal(detached?.threadId,"actual-detached-thread");
  Object.assign(missed,{finished:replyAt,threadId:"mail-thread",mailReplyThreadId:detached?.threadId,result:detached?.reply.result,status:"done",replies:[direct]});
  writeTeamJson(dir,"mail-deliveries.json",[{id:missed.id,role:"Instinct",state:"sent",recipient:INSTINCT_EMAIL,threadId:missed.threadId,messageId:"message",body:job.body,at:sentAt}]);
  writeTeamJson(dir,"projects.json",[r]);
  const reported=collectActivity(dir);
  assert.ok(!reported.some(row=>row.stepId===missed.id));
  assert.equal(sealedMail(dir).hidden({subject:"direct reply",threadId:missed.threadId}),true);
  assert.equal(sealedMail(dir).hidden({subject:"alternate reply",threadId:missed.mailReplyThreadId}),true);
  assert.equal(sealedMail(dir).hidden({subject:"unknown thread",snippet:incoming}),true);
  assert.equal(sealedMail(dir).hidden({subject:"original request "+missed.id}),true);
  assert.ok(advanceCouncil(r,now+3000));
  assert.equal(round.locked,true);
  writeTeamJson(dir,"projects.json",[r]);
  writeTeamJson(dir,"browser-jobs.json",[{...job,state:"reply",providerPending:undefined,reply:{role:"Instinct",direction:"received",url:job.target,messageId:"late-web-reply",at:new Date(now+4000).toISOString(),body:`[FROM:Instinct]\nAH-DONE ${missed.id} Instinct\nrequest_id: ${missed.id}\nVOTE: NO\nAH-END`}}]);
  const rows=collectActivity(dir).filter(row=>row.stepId===missed.id && row.direction==="incoming");
  assert.equal(rows.length,1);
  assert.equal(rows[0].body,incoming);
  assert.equal(missed.result,"VOTE: YES");
  assert.equal(activityReplyProof(activityArchiveContent(rows[0]),r,missed,missed.result!,rows)?.id,rows[0].id);
  assert.equal(sealedMail(dir).hidden({subject:"direct reply",threadId:missed.threadId}),false);
  const next=r.stages.find(step=>step.roundId===c.rounds.at(-1)?.id && step.role==="Instinct")!;
  assert.equal(canCarryInstinctMail(r,next),true);
  r.paused=true;assert.equal(canCarryInstinctMail(r,next),false);r.paused=false;
  missed.replies![0].from="other@example.test";
  assert.equal(canCarryInstinctMail(r,next),false);
 } finally {rmSync(dir,{force:true,recursive:true});}
});

test("an Instinct draft blocks WhatsApp without blocking a verified direct mail route", () => {
  const proof = run("proof", ["Instinct"]);
  const previous = proof.stages[0];
  Object.assign(previous, {
    status: "done", started: noon.toISOString(), instinctMailFallback: true, threadId: "direct-thread", result: "VERIFIED: reply",
    replies: [{id:"direct-incoming", at:new Date(+noon+1000).toISOString(), from:INSTINCT_EMAIL, sent:false,
      body: "AH-DONE " + previous.id + " Instinct\nVERIFIED: reply\nAH-END"}],
  });
  const r = run("next", [], {kind:"entry", key:"next", deadline:example.deadline});
  r.council = {track:"contest", state:"active", rounds:[], continuous:false, allowCode:false};
  openMeeting(r, "roles", "", 1, undefined, +noon);
  const step = r.stages.find(s => s.role === "Instinct")!;
  assert.equal(canCarryInstinctMail(r,step,[proof]),true);
  Object.assign(step,{status:"attention", started:noon.toISOString(), detail:egoExistingDraft, browserJobId:step.id});
  const job: BrowserJob = {id:step.id, role:"Instinct", driver:"ego", state:"attention", target:"https://web.whatsapp.com/",
    body:"original project request", at:noon.toISOString(), detail:egoExistingDraft,
    origin:{runId:r.id,stepId:step.id,title:r.title}};
  const outgoing={body:job.body,url:job.target,messageId:"provider-message",at:job.at};
  const eligible=(candidate:BrowserJob, source:ProjectRun[]= [proof], now=+noon)=>canUseMailForInstinctDraft(r,step,[candidate],source,now);
  assert.equal(eligible(job),true);
  assert.equal(eligible(job,[]),false);
  assert.equal(eligible({...job,state:"uncertain"}),false);
  assert.equal(eligible({...job,outgoing}),false);
  assert.equal(eligible({...job,providerPending:outgoing}),false);
  assert.equal(eligible({...job,origin:{...job.origin,runId:"other"}}),false);
  assert.equal(eligible(job,[proof],r.council.rounds[0].deadline),false);
  r.council.state="complete";
  assert.equal(eligible(job),false);

  const team = run("team", ["Instinct"]);
  const contribution = Object.assign(team.stages[0], {phase:"contribution" as const, status:"attention" as const,
    detail:egoExistingDraft, browserJobId:team.stages[0].id});
  const pending = {...job, id:contribution.id, origin:{runId:team.id,stepId:contribution.id,title:team.title}};
  assert.equal(canContinueTeamInstinctByMail(team,contribution,[pending],[proof]),true);
  assert.equal(canContinueTeamInstinctByMail(team,contribution,[{...pending,outgoing}],[proof]),false);
  assert.equal(canContinueTeamInstinctByMail(team,contribution,[{...pending,providerPending:outgoing}],[proof]),false);
  assert.equal(canContinueTeamInstinctByMail(team,contribution,[pending],[]),false);
  assert.equal(canContinueTeamInstinctByMail({...team,paused:true},contribution,[pending],[proof]),false);
});

test("a held production round consumes only its existing service receipts and advances once", () => {
 const dir=mkdtempSync(join(tmpdir(),"held-contest-"));
 try {
  const r=run("contest",[],{kind:"entry",key:"contest",deadline:example.deadline});
  r.council={track:"contest",state:"active",rounds:[],continuous:false,allowCode:false,production:true};
  openMeeting(r,"work","",1,undefined,+noon);
  const round=r.council.rounds[0], dot=r.stages.find(step=>step.role==="Dot")!;
  const vooy=r.stages.find(step=>step.role==="Vooy")!;
  Object.assign(dot,{status:"waiting",started:noon.toISOString(),browserJobId:dot.id,transport:"browser"});
  Object.assign(vooy,{status:"waiting",started:noon.toISOString(),androidJobId:vooy.id,transport:"android"});
  const at=new Date(round.deadline+1).toISOString();
  assert.ok(advanceCouncil(r,round.deadline));
  round.transportGraceUsed=true;
  const url="https://chatgpt.com/dots/12345678-1234-1234-1234-123456789abc~0123456789abcdef0123456789abcdef";
  const browser={id:dot.id,at:noon.toISOString(),role:"Dot",state:"reply",
   origin:{runId:r.id,stepId:dot.id,title:r.title},outgoing:{at:noon.toISOString()},
   reply:{role:"Dot",direction:"received",url,at,messageId:"agent-message",
    body:`[FROM:Dot]\nAH-DONE ${dot.id} Dot\nrequest_id: ${dot.id}\nARTIFACT: 완성한 실제 초안\nAH-END`}};
  const android={id:vooy.id,at:noon.toISOString(),role:"Vooy",state:"reply",replyAt:at,
   origin:{runId:r.id,stepId:vooy.id,title:r.title,from:"team"},
   reply:`[FROM:Vooy]\nAH-DONE ${vooy.id} Vooy\nARTIFACT: 공식 규정 확인표\nAH-END`};
  writeTeamJson(dir,"browser-jobs.json",[{...browser,origin:{...browser.origin,runId:"different"}}]);
  writeTeamJson(dir,"android-jobs.json",[android]);
  assert.deepEqual(reconcileHeldContestReceipts(dir,[r],round.deadline+1),{received:true,advanced:false,draftCleared:false});
  assert.equal(vooy.status,"done");
  assert.equal(dot.status,"waiting");
  writeTeamJson(dir,"browser-jobs.json",[browser]);
  r.paused=true;
  assert.deepEqual(reconcileHeldContestReceipts(dir,[r],round.deadline+1),{received:false,advanced:false,draftCleared:false});
  r.paused=false;
  assert.deepEqual(reconcileHeldContestReceipts(dir,[r],Date.parse(example.deadline)),{received:false,advanced:false,draftCleared:false});
  assert.deepEqual(reconcileHeldContestReceipts(dir,[r],round.deadline+1),{received:true,advanced:true,draftCleared:false});
  assert.equal(dot.status,"done");
  assert.equal(dot.browserJobId,browser.id);
  assert.equal(r.council.rounds.at(-1)!.agenda,"review");
  assert.match(r.council.rounds.at(-1)!.material,/완성한 실제 초안/);
  assert.deepEqual(reconcileHeldContestReceipts(dir,[r],round.deadline+2),{received:false,advanced:false,draftCleared:false});
 } finally {rmSync(dir,{force:true,recursive:true});}
});

test("a held Cue round recovers a full archived reply without accepting old, partial, or outgoing text", () => {
 const dir=mkdtempSync(join(tmpdir(),"held-cue-archive-"));
 try {
  const r=run("contest",[],{kind:"entry",key:"contest",deadline:example.deadline});
  r.council={track:"contest",state:"active",rounds:[],continuous:false,allowCode:false,production:true};
  openMeeting(r,"finalVote","검수",1,undefined,+noon);
  const round=r.council.rounds[0], cue=r.stages.find(step=>step.role==="Cue")!;
  Object.assign(cue,{status:"waiting",started:noon.toISOString(),androidJobId:cue.id,transport:"android"});
  assert.ok(advanceCouncil(r,round.deadline));
  round.transportGraceUsed=true;
  const at=new Date(+noon+60_000).toISOString();
  const body=`AH-DONE ${cue.id} Cue\nrequest_id: ${cue.id}\n\nVOTE: NO\n요건 증빙이 없습니다.\nAH-END`;
  const job={id:cue.id,at:noon.toISOString(),role:"Cue",state:"submitted",wireFormat:"readable",
   origin:{runId:r.id,stepId:cue.id,title:r.title,from:"team"},wireText:"original request",body:"검수 요청"};
  const item=(body:string,date=at)=>({id:"snapshot",role:"Cue",title:"Cue 대화",body,at:date,questions:[]});
  const history=(items:ReturnType<typeof item>[])=>writeTeamJson(dir,"bluestacks-conversations.json",items);
  writeTeamJson(dir,"android-jobs.json",[job,{...job,id:"another-job",wireText:body.replace("VOTE: NO","VOTE: YES")}]);
  writeFileSync(join(dir,"bluestacks-conversations.json"),"{broken");
  assert.equal(reconcileHeldContestReceipts(dir,[r],round.deadline+1).received,false);
  history([item(body,new Date(+noon-1000).toISOString()),item(body.replace("AH-END","")),
   item(body.replace("VOTE: NO","VOTE: YES")),item(body.replace("request_id: "+cue.id,"request_id: other"))]);
  assert.equal(reconcileHeldContestReceipts(dir,[r],round.deadline+1).received,false);
  history([item(body), item(body.replace("요건 증빙이 없습니다.","추가 정보"))]);
  assert.equal(reconcileHeldContestReceipts(dir,[r],round.deadline+1).received,false);
  history([item(body),item("이전 메시지\n\n"+body+"\n\n다음 메시지")]);
  assert.equal(reconcileHeldContestReceipts(dir,[r],round.deadline+1).received,true);
  assert.equal(cue.status,"done");
  assert.equal(cue.finished,at);
  assert.match(cue.result??"",/VOTE: NO/);
  assert.equal(reconcileHeldContestReceipts(dir,[r],round.deadline+2).received,false);
 } finally {rmSync(dir,{force:true,recursive:true});}
});

test("review begins with the actual draft and two support artifacts while the same Instinct request continues",()=>{
 const r=run("parallel",[],{kind:"entry",key:"parallel",deadline:example.deadline});
 r.council={track:"contest",state:"active",rounds:[],continuous:false,allowCode:false,production:true};
 openMeeting(r,"work","",1,undefined,+noon);
 const work=r.council.rounds.at(-1)!;
 const research=r.stages.find(s=>s.role==="Instinct")!;
 Object.assign(research,{status:"waiting",started:noon.toISOString(),browserJobId:"original-browser-job",transport:"browser"});
 const proof=(step:Step,result:string)=>Object.assign(step,{status:"done" as const,result});
 for(const s of r.stages.filter(s=>s.role!=="Instinct"&&s.role!=="Vooy"))proof(s,`ARTIFACT: ${s.role}의 실제 결과`);
 assert.equal(advanceCouncil(r,+noon+60_000),false);
 proof(r.stages.find(s=>s.role==="Vooy")!,"ARTIFACT: 검증표");
 assert.ok(advanceCouncil(r,+noon+60_000));
 const review=r.council.rounds.at(-1)!;
 assert.equal(review.agenda,"review");
 assert.equal(review.backgroundWorkStepId,research.id);
 assert.match(review.material,/Dot · ARTIFACT/);
 assert.equal(activeSteps(r).at(-1),research);
 assert.equal(activeSteps(r).at(-1)?.browserJobId,"original-browser-job");
 assert.ok(work.closed);
 for(const s of r.stages.filter(s=>s.roundId===review.id))proof(s,`REVIEW: ${s.role}가 실제 초안을 검토`);
 assert.ok(advanceCouncil(r,+noon+120_000));
 const revise=r.council.rounds.at(-1)!;
 assert.equal(revise.agenda,"revise");
 assert.ok(activeSteps(r).includes(research));
 proof(research,"ARTIFACT: 공식 심사표와 비교한 사례");
 proof(r.stages.find(s=>s.roundId===revise.id)!,"ARTIFACT: 수정본");
 assert.ok(advanceCouncil(r,+noon+180_000));
 const final=r.council.rounds.at(-1)!;
 assert.equal(final.agenda,"finalVote");
 assert.match(final.material,/Instinct의 뒤이은 심사 근거\nARTIFACT: 공식 심사표와 비교한 사례/);
 assert.deepEqual(activeSteps(r).map(s=>s.role),["Cue","Pickle"]);
 assert.equal(councilResult(r),undefined);
});

test("a Dot revision gets its reply time from the observed send, capped by the official deadline",()=>{
 const r=run("revision-window",[],{kind:"entry",key:"entry",deadline:new Date(+noon+19*60_000).toISOString()});
 r.council={track:"contest",state:"active",rounds:[],continuous:false,allowCode:false,production:true};
 openMeeting(r,"revise","실제 초안",1,undefined,+noon);
 const round=r.council.rounds[0],step=activeSteps(r)[0];
 Object.assign(step,{status:"waiting",browserJobId:"ongoing",browserSentAt:new Date(+noon+11*60_000).toISOString()});
 assert.ok(advanceCouncil(r,+noon+12*60_000));
 assert.equal(round.deadline,+noon+19*60_000);
 assert.equal(r.council.rounds.length,1);
 assert.equal(activeSteps(r)[0].browserJobId,"ongoing");
 assert.ok(advanceCouncil(r,round.deadline));
 assert.equal(r.council.rounds.at(-1)!.agenda,"finalVote");
});

test("late Dot proof replaces the old final handoff and only the checked version is eligible to submit",()=>{
 const r=run("late-final",[],{kind:"entry",key:"entry",deadline:example.deadline});
 r.council={track:"contest",state:"active",rounds:[],continuous:false,allowCode:false,production:true};
 openMeeting(r,"work","",1,undefined,+noon);
 const work=r.council.rounds.at(-1)!;
 work.closed=noon.toISOString();
 Object.assign(r.stages.find(s=>s.roundId===work.id&&s.role==="Dot")!,{status:"done",result:"ARTIFACT: 최초 작품"});
 openMeeting(r,"revise","최초 작품",1,undefined,+noon);
 const revision=r.council.rounds.at(-1)!;
 revision.closed=new Date(+noon+12*60_000).toISOString();
 const dot=activeSteps(r)[0];
 Object.assign(dot,{status:"waiting",browserJobId:"same-request",transport:"browser"});
 openMeeting(r,"finalVote","검수 대상은 최초 작품입니다.",1,undefined,+noon+12*60_000);
 const old=r.council.rounds.at(-1)!;
 const votes=()=>r.stages.filter(s=>s.roundId===r.council!.rounds.at(-1)!.id);
 const approve=(step:Step)=>Object.assign(step,{status:"done",result:"VOTE: YES\nVERIFIED: 검수한 판본의 요건 확인"});
 for(const step of votes())approve(step);
 assert.equal(activeSteps(r).at(-1)?.browserJobId,"same-request");
 Object.assign(dot,{status:"done",result:"ARTIFACT: 실제로 수정된 작품"});
 const legacy=structuredClone(r);
 legacy.council!.state="complete";
 Object.assign(legacy.council!.rounds.at(-1)!,{closed:new Date(+noon+13*60_000).toISOString(),locked:true});
 assert.equal(councilResult(legacy)?.contributions[0].item,"최초 작품");
 assert.ok(advanceCouncil(r,+noon+13*60_000));
 const fresh=r.council.rounds.at(-1)!;
 assert.notEqual(fresh.id,old.id);
 assert.equal(fresh.reviewedRevisionStepId,dot.id);
 assert.match(fresh.material,/실제로 수정된 작품/);
 assert.equal(councilResult(r),undefined);
 assert.equal(advanceCouncil(r,+noon+14*60_000),false);
 for(const step of votes())approve(step);
 assert.ok(advanceCouncil(r,+noon+15*60_000));
 assert.equal(councilResult(r)?.contributions[0].item,"실제로 수정된 작품");
});
function run(id:string,roles:ActiveRole[],contest?:ContestJob):ProjectRun{
  return {id,at:noon.toISOString(),project:"kirio-contest",title:id,brief:id,context:"",mode:"connected",paused:false,contest,
    stages:roles.map(role=>({role,work:"work",id:crypto.randomUUID(),status:"pending"}))};
}
test("Seoul noon rolls over at 12:00 and crosses year boundary",()=>{
  assert.equal(nextNoon(new Date(+noon-1)),noon.toISOString());
  assert.equal(nextNoon(noon),"2026-11-28T03:00:00.000Z");
  assert.equal(nextNoon(new Date("2026-12-31T23:59:00+09:00")),"2027-01-01T03:00:00.000Z");
});
test("eligibility, actual deadline, canonical official link and time needed",()=>{
  const rows=selectedEntries("ENTRY "+JSON.stringify(example),+noon);
  assert.equal(rows[0].url,"https://contest.example/enter");
  const invalid:number[]=[];
  assert.equal(selectedEntries("ENTRY {bad}\nENTRY "+JSON.stringify(example),+noon,line=>invalid.push(line)).length,1);
  assert.deepEqual(invalid,[1]);
  assert.deepEqual(selectedEntries("NO_MATCH\n근거",+noon),[]);
  assert.throws(()=>selectedEntries("모두 좋아요",+noon));
  assert.throws(()=>selectedEntries("ENTRY "+JSON.stringify({...example,eligible:false}),+noon));
  assert.equal(selectedEntries("ENTRY "+JSON.stringify({...example,deadline:"2025-11-11T00:00Z"}),+noon).length,0);
  assert.ok(priority({...example,hours:15},example)<0);
});
test("no unsolicited launch before noon; ordered, bounded and restart-safe daily projects",async t=>{
  const dir=mkdtempSync(join(tmpdir(),"hub-contest-"));t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const launches:ContestJob[]=[];
  const launch=(id:string,title:string,brief:string,roles:ActiveRole[],job:ContestJob)=>{
    launches.push(job);const r=run(id,roles,job);
    if(job.kind==="entry"){r.council={track:"contest",state:"active",rounds:[],continuous:false,allowCode:true};openMeeting(r,"roles");}
    writeTeamJson(dir,"projects.json",[...readRuns(dir),r]);
  };
  const search=async()=>({sources:["테스트"],leads:[]});
  await contestTick(dir,launch,new Date(+noon-1),search);assert.equal(launches.length,0);
  await contestTick(dir,launch,noon,search);
  const [scout]=readRuns(dir);assert.deepEqual(scout.stages.map(s=>s.role),["Instinct"]);
  const candidates=Array.from({length:5},(_,i)=>({...example,hours:i+1,url:"https://contest.example/"+i}));
  scout.stages[0].status="done";scout.stages[0].result=[...candidates,candidates[0]].map(x=>"ENTRY "+JSON.stringify(x)).join("\n");
  writeTeamJson(dir,"projects.json",[scout]);
  await contestTick(dir,launch,noon,search);
  await contestTick(dir,launch,noon,search);
  const desk=readDesk(dir);assert.equal(desk.scans.length,1);assert.equal(desk.opportunities.length,5);
  assert.equal(launches.filter(j=>j.kind==="entry").length,3);assert.equal(desk.opportunities.filter(o=>o.councilId).length,3);
  assert.equal(desk.opportunities[0].councilId,undefined);
  assert.throws(()=>approveSubmission(dir,desk.opportunities[4].id,noon));
  const all=readRuns(dir),council=all.find(r=>r.id===desk.opportunities[4].id)!;
  for(const agenda of ["revise","finalVote"] as const){
    openMeeting(council,agenda);
    const round=council.council!.rounds.at(-1)!;
    round.closed=noon.toISOString(); round.locked=true;
    for(const s of council.stages.filter(s=>s.roundId===round.id)){s.status="done";s.result=agenda==="revise"?"ARTIFACT: final":"VOTE: YES";}
  }
  council.council!.state="complete";writeTeamJson(dir,"projects.json",all);
  approveSubmission(dir,council.id,noon);approveSubmission(dir,council.id,noon);
  await contestTick(dir,launch,noon,search);await contestTick(dir,launch,noon,search);
  assert.equal(launches.filter(j=>j.kind==="submission").length,1);
  assert.deepEqual(readRuns(dir).find(r=>r.contest?.kind==="submission")!.stages.map(s=>s.role),["Pickle"]);
  editDesk(dir,s=>{s.enabled=false;});
  await contestTick(dir,launch,new Date(+noon+86400000),async()=>{throw Error("disabled");});
  assert.equal(readDesk(dir).scans.length,1);
});
test("busy roles and expired deadlines never receive new jobs; free workers can help other projects",()=>{
  const project=run("secondary",members,{kind:"entry",key:"b",deadline:example.deadline});
  const work=run("focus",members,{kind:"entry",key:"a",deadline:example.deadline});
  work.council={track:"contest",state:"active",rounds:[],continuous:false,allowCode:false};openMeeting(work,"work");
  const first=work.council.rounds.at(-1)!;
  work.council.dependencies={Cue:["Pickle"]};
  const get=(role:ActiveRole)=>project.stages.find(s=>s.role===role)!;
  assert.equal(contestCanStart(project,get("Cue"),[work,project],new Set(),+noon),false);
  for(const role of ["Dot","Poke","Vooy"] as const)assert.equal(contestCanStart(project,get(role),[work,project],new Set(),+noon),true);
  const waiting=work.stages.find(s=>s.roundId===first.id&&s.role==="Dot")!;waiting.status="waiting";waiting.started=noon.toISOString();
  assert.equal(contestCanStart(project,get("Dot"),[work,project],new Set(),+noon),false);
  assert.equal(contestCanStart(project,get("Poke"),[],new Set(["Poke"]),+noon),false);
  assert.equal(contestCanStart(project,get("Poke"),[],new Set(),Date.parse(example.deadline)),false);
});
test("a long production browser wait allows one more entry without resetting the original handoff",()=>{
  const setup=(id:string)=>{
    const r=run(id,["Dot","Instinct"],{kind:"entry",key:id,deadline:example.deadline});
    r.council={track:"contest",state:"active",rounds:[],continuous:false,allowCode:false};
    openMeeting(r,"work","",1,undefined,+noon);
    for(const s of r.stages.filter(s=>s.roundId===r.council!.rounds.at(-1)?.id)){
      s.status="waiting";s.started=noon.toISOString();s.transport="browser";s.browserJobId=s.id;
    }
    return r;
  };
  const primary=setup("primary"),alsoWaiting=setup("also-waiting");
  const other=run("secondary",["Dot","Instinct"],{kind:"entry",key:"secondary",deadline:example.deadline});
  const before=JSON.stringify(primary);
  for(const s of other.stages){
    assert.equal(contestCanStart(other,s,[primary,other],new Set(),+noon+9*60_000),false);
    assert.equal(contestCanStart(other,s,[primary,other],new Set(),+noon+10*60_000),true);
    assert.equal(contestCanStart(other,s,[primary,alsoWaiting,other],new Set(),+noon+10*60_000),false);
  }
  assert.equal(JSON.stringify(primary),before);
});
test("one production revision can use Dot ahead of two stale work waits",()=>{
 const task=(id:string,agenda:"work"|"revise")=>{
  const r=run(id,[],{kind:"entry",key:id,deadline:example.deadline});
  r.council={track:"contest",state:"active",rounds:[],continuous:false,allowCode:false,production:true};
  openMeeting(r,agenda,"",1,undefined,+noon-20*60_000);
  return {run:r,step:activeSteps(r).find(s=>s.role==="Dot")!};
 };
 const pending=task("revision","revise"),old=task("old","work"),older=task("older","work"),other=task("other","revise");
 for(const job of [old,older,other])Object.assign(job.step,{status:"waiting",transport:"browser",started:new Date(+noon-15*60_000).toISOString()});
 assert.ok(contestDispatchRank(pending.run.contest!,pending.run.council!.rounds[0])<contestDispatchRank(old.run.contest!,old.run.council!.rounds[0]));
 assert.ok(contestCanStart(pending.run,pending.step,[old.run,older.run,pending.run],new Set(),+noon));
 assert.equal(contestCanStart(pending.run,pending.step,[old.run,older.run,other.run,pending.run],new Set(),+noon),false);
 assert.equal(contestCanStart(pending.run,pending.step,[old.run,older.run,pending.run],new Set(["Dot"]),+noon),false);
});
test("each new noon scan proceeds past two stale production waits and earlier unreturned scans",async()=>{
 const dir=mkdtempSync(join(tmpdir(),"autoss-noon-replay-"));
 try {
  const longWait=(id:string)=>{
    const r=run(id,["Instinct"],{kind:"entry",key:id,deadline:"2027-02-01T12:00+09:00"});
    r.council={track:"contest",state:"active",rounds:[],continuous:false,allowCode:false,production:true};
    openMeeting(r,"work","",1,undefined,+noon-25*60_000);
    const step=r.stages.find(s=>s.roundId===r.council!.rounds[0].id&&s.role==="Instinct")!;
    Object.assign(step,{status:"waiting",started:new Date(+noon-25*60_000).toISOString(),transport:"browser"});
    return r;
  };
  const carry=[longWait("entry-a"),longWait("entry-b")];
  const legacy=run("yesterday",["Instinct"],{kind:"scan",key:"2026-11-26"});
  Object.assign(legacy.stages[0],{status:"waiting",started:new Date(+noon-86_400_000).toISOString(),transport:"browser"});
  carry.push(legacy);
  assert.equal(contestDeadline(legacy.contest),+noon);
  assert.ok(contestDispatchRank(legacy.contest!)<contestDispatchRank(carry[0].contest!));
  readDesk(dir,new Date(+noon-1000));
  writeTeamJson(dir,"projects.json",carry);
  const dispatched=new Set<string>();
  let now=+noon;
  const launch=(id:string,_title:string,_brief:string,roles:ActiveRole[],job:ContestJob)=>{
    const current=run(id,roles,job);
    assert.equal(contestDeadline(job),now+86_400_000);
    assert.ok(contestCanStart(current,current.stages[0],carry,new Set(),now));
    Object.assign(current.stages[0],{status:"waiting",started:new Date(now).toISOString(),transport:"browser"});
    carry.push(current);
    writeTeamJson(dir,"projects.json",carry);
    assert.ok(!dispatched.has(id));
    dispatched.add(id);
  };
  for(let day=0;day<31;day++){
    now=+noon+day*86_400_000;
    const fixtures=async()=>({leads:[],sources:["test"]});
    await contestTick(dir,launch,new Date(now),fixtures);
    await contestTick(dir,launch,new Date(now),fixtures);
  }
  assert.equal(dispatched.size,31);
  assert.equal(readDesk(dir).scans.length,31);
 } finally { rmSync(dir,{recursive:true,force:true}); }
});
test("a submission needs a real receipt from Pickle",()=>{
  const r=run("submission",["Pickle"]);const step:Step=r.stages[0];
  step.status="done";for(const text of ["완료","RECEIPT NONE","RECEIPT ID pending","RECEIPT ID N/A"]){step.result=text;assert.equal(submissionReceipt(r),undefined);}
  step.result="RECEIPT ID ENTRY-2201";assert.equal(submissionReceipt(r),"ENTRY-2201");
  step.result="RECEIPT https://contest.example/receipt/2201";assert.equal(submissionReceipt(r),"https://contest.example/receipt/2201");
});

test("the daily desktop trigger catches up once and never duplicates a scan already run by the Hub clock",async t=>{
 const dir=mkdtempSync(join(tmpdir(),"hub-daily-"));t.after(()=>rmSync(dir,{recursive:true,force:true}));
 editDesk(dir,s=>{s.enabled=false;s.next=nextNoon(noon);});
 requestDailyScan(dir,new Date(+noon-1000));assert.equal(readDesk(dir).next,nextNoon(noon));
 requestDailyScan(dir,noon);assert.equal(readDesk(dir).next,noon.toISOString());
 let launched=0;
 const launch=(id:string,_title:string,_brief:string,roles:ActiveRole[],job:ContestJob)=>{launched++;writeTeamJson(dir,"projects.json",[run(id,roles,job)]);};
 await contestTick(dir,launch,noon,async()=>({sources:["test"],leads:[]}));
 requestDailyScan(dir,new Date(+noon+3600000));
 await contestTick(dir,launch,new Date(+noon+3600000),async()=>assert.fail("must not scrape again"));
 assert.equal(launched,1);assert.equal(readDesk(dir).next,nextNoon(noon));
});

test("a fresh install catches up today's noon and survives all-feed outages without duplicate work",async t=>{
 const dir=mkdtempSync(join(tmpdir(),"hub-contest-outage-"));t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const first=new Date(+noon+60_000);
 const launches:ContestJob[]=[];
 const launch=(id:string,_title:string,_brief:string,roles:ActiveRole[],job:ContestJob)=>{
   launches.push(job);
   writeTeamJson(dir,"projects.json",[...readRuns(dir),run(id,roles,job)]);
 };
 let requests=0;
 const unavailable=async()=>{requests++;return {leads:[],sources:["feed offline"],availableSources:0};};
 await contestTick(dir,launch,first,unavailable);
 const retry1=readDesk(dir).discoveryRetry!;
 assert.equal(retry1.nextAt,new Date(+first+5*60_000).toISOString());
 assert.equal(requests,1);
 assert.equal(launches.length,0);
 await contestTick(dir,launch,new Date(+first+4*60_000),unavailable);
 assert.equal(requests,1);
 await contestTick(dir,launch,new Date(retry1.nextAt),unavailable);
 const retry2=readDesk(dir).discoveryRetry!;
 assert.equal(retry2.nextAt,new Date(+first+20*60_000).toISOString());
 await contestTick(dir,launch,new Date(retry2.nextAt),unavailable);
 assert.equal(requests,3);
 assert.equal(launches.length,1);
 assert.equal(launches[0].key,"2026-11-27");
 assert.ok(launches[0].discovery?.sources.includes("Instinct 직접 조사"));
 assert.equal(readDesk(dir).discoveryRetry,undefined);
 await contestTick(dir,launch,new Date(+first+24*60*60_000),async()=>({leads:[],sources:["available, no listings"],availableSources:1}));
 assert.deepEqual(launches.map(job=>job.key),["2026-11-27","2026-11-28"]);
});

test("a missing scan ledger record is restored from the actual dated project and imports its reply",async t=>{
 const dir=mkdtempSync(join(tmpdir(),"hub-scan-ledger-"));t.after(()=>rmSync(dir,{recursive:true,force:true}));
 let launches=0;
 const launch=(id:string,_title:string,_brief:string,roles:ActiveRole[],job:ContestJob)=>{
   launches++;
   writeTeamJson(dir,"projects.json",[run(id,roles,job)]);
 };
 await contestTick(dir,launch,noon,async()=>({leads:[{title:example.title,url:example.url}],sources:["confirmed source"],availableSources:1}));
 const [scan]=readRuns(dir);
 Object.assign(scan.stages[0],{status:"done",result:"ENTRY "+JSON.stringify(example)});
 writeTeamJson(dir,"projects.json",[scan]);
 editDesk(dir,s=>{s.scans=[];s.next=noon.toISOString();});
 await contestTick(dir,launch,new Date(+noon+60_000),async()=>assert.fail("must restore without searching twice"));
 const desk=readDesk(dir);
 assert.equal(desk.scans.length,1);
 assert.equal(desk.scans[0].id,scan.id);
 assert.equal(desk.scans[0].count,1);
 assert.deepEqual(desk.scans[0].sources,["confirmed source"]);
 assert.equal(desk.scans[0].imported,true);
 assert.equal(desk.opportunities.length,1);
 assert.equal(launches,2); // One scan and the new eligible entry.
 assert.equal(desk.next,nextNoon(noon));
});

test("a slow catch-up crossing noon leaves the slot to the current day's scan",async t=>{
 const dir=mkdtempSync(join(tmpdir(),"hub-scan-rollover-"));t.after(()=>rmSync(dir,{recursive:true,force:true}));
 let at=new Date(+noon-500);
 readDesk(dir,at);
 editDesk(dir,s=>{s.next=new Date(+noon-86_400_000).toISOString();});
 const launches:ContestJob[]=[];
 const launch=(id:string,_title:string,_brief:string,roles:ActiveRole[],job:ContestJob)=>{
   launches.push(job);
   writeTeamJson(dir,"projects.json",[run(id,roles,job)]);
 };
 const success={leads:[],sources:["available"],availableSources:1};
 await contestTick(dir,launch,undefined,async()=>{at=new Date(+noon+500);return success;},()=>at);
 assert.equal(launches.length,0);
 await contestTick(dir,launch,undefined,async()=>success,()=>at);
 assert.deepEqual(launches.map(job=>job.key),["2026-11-27"]);
});

test("standing authorization submits once only after six completed artifacts and affirmative final ballots",async t=>{
 const dir=mkdtempSync(join(tmpdir(),"hub-auto-submit-"));t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const entry=run("entry",members,{kind:"entry",key:"entry",deadline:example.deadline});
 entry.council={track:"contest",state:"active",rounds:[],continuous:false,allowCode:false};
 for(const agenda of ["revise","finalVote"] as const){
  openMeeting(entry,agenda);const round=entry.council.rounds.at(-1)!;round.closed=noon.toISOString();round.locked=true;
  for(const s of entry.stages.filter(s=>s.roundId===round.id)){s.status="done";s.result=agenda==="revise"?"ARTIFACT: actual output":"VOTE: YES";}
 }
 entry.council.state="complete";
 writeTeamJson(dir,"projects.json",[entry]);
 editDesk(dir,s=>{s.enabled=false;s.opportunities=[{...example,id:"entry",day:"2026-11-27",councilId:"entry"}];});
 let count=0;const launch=(id:string,_title:string,brief:string,roles:ActiveRole[],job:ContestJob)=>{
  assert.deepEqual(roles,["Pickle"]);assert.match(brief,/일반적인 제출을 다시 승인받을 필요는 없습니다/);assert.match(brief,/중복 제출/);assert.match(brief,/비용 결제/);
  count++;writeTeamJson(dir,"projects.json",[entry,run(id,roles,job)]);
 };
 await contestTick(dir,launch,noon);assert.equal(count,0);
 editDesk(dir,s=>{s.autoSubmit=true;s.authorizedAt=noon.toISOString();});
 const vote=entry.stages.at(-1)!;vote.result="VOTE: NO";writeTeamJson(dir,"projects.json",[entry]);
 await contestTick(dir,launch,noon);assert.equal(count,0);
 vote.result="VOTE: YES";const artifact=entry.stages.find(s=>s.result?.startsWith("ARTIFACT"))!;artifact.result="계획만 있음";writeTeamJson(dir,"projects.json",[entry]);
 await contestTick(dir,launch,noon);assert.equal(count,0);
 artifact.result="ARTIFACT: actual file";writeTeamJson(dir,"projects.json",[entry]);
 entry.council.internalDraft=true;writeTeamJson(dir,"projects.json",[entry]);
 await contestTick(dir,launch,noon);assert.equal(count,0);
 assert.throws(()=>approveSubmission(dir,"entry",noon),/내부 검토/);
 delete entry.council.internalDraft;writeTeamJson(dir,"projects.json",[entry]);
 await contestTick(dir,launch,noon);await contestTick(dir,launch,noon);assert.equal(count,1);
});


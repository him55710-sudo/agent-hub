import test from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {nextNoon,contestTick,contestCanStart,contestDeadline,contestDispatchRank,selectedEntries,priority,readDesk,editDesk,approveSubmission,requestDailyScan,type ContestJob} from "../src/lib/contest-desk";
import {submissionReceipt} from "../src/lib/contest-status";
import {writeTeamJson} from "../src/lib/team-feed";
import {readRuns} from "../src/lib/project-store";
import {advanceCouncil,councilHandoff,councilResult,members,openMeeting,recoverContestRound,startContestProduction,transportTimeout} from "../src/lib/kirio";
import {activeSteps,type ProjectRun,type Step} from "../src/lib/project-plan";
import type {ActiveRole} from "../src/lib/operating-guide";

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
 await contestTick(dir,launch,noon);await contestTick(dir,launch,noon);assert.equal(count,1);
});


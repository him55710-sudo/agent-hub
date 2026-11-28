import { test } from "node:test";
import assert from "node:assert/strict";
import { androidProjectStep, canReadHeldAndroidReceipt, completedAndroidContestReply, heldAndroidReceipts, usesNativeProjectStep, nativeContextParts, referenceDeliveredToApp, recoverableAndroidForeground } from "../src/lib/project-android";
import { androidForegroundChanged, androidReplyInspectionBudget, androidWireText, readableAndroidText } from "../src/lib/android-bridge";
import type { AndroidJob } from "../src/lib/android-bridge";
import { makeHandoff, type ProjectRun } from "../src/lib/project-plan";
import { nativeJobQuestions } from "../src/lib/android-questions";
import { openMeeting, transportTimeout } from "../src/lib/kirio";
const run = (): ProjectRun => ({id:"run",project:"hub",title:"연결 검증",brief:"작업",context:"",mode:"connected",at:"now",paused:false,stages:[{id:"step-id",role:"Pickle",work:"검수",status:"pending"}]});
const transport = (job?: AndroidJob) => {
 let sends=0, reads=0, text="";
 return { configured:()=>true,find:()=>job,send:async(_dir:string,id:string,role:AndroidJob["role"],body:string)=>{sends++;text=body;return {id,role,body,wireText:"",state:"submitted" as const,at:"now"};},reply:async()=>{reads++;return job!;},lock:async<T>(action:()=>Promise<T>)=>action(),stats:()=>({sends,reads,text}) };
};
test("held native receipt lookup accepts only the still-open round's submitted request", () => {
 const r=run(), now=Date.now(), started=new Date(now-3600_000).toISOString();
 r.stages=[];
 r.contest={kind:"entry",key:"held-native-receipt",deadline:new Date(now+60_000).toISOString()};
 r.council={track:"contest",state:"active",rounds:[],continuous:false,allowCode:false};
 openMeeting(r,"roleVote","작업 분담",1);
 const step=r.stages.find(row=>row.role==="Cue")!;
 Object.assign(step,{status:"waiting",started});
 const job:AndroidJob={role:"Cue",id:step.id,state:"submitted",body:"원래 요청",wireText:"원래 요청",
  at:started,origin:{runId:r.id,stepId:step.id,title:r.title,from:"team"}};
 assert.equal(canReadHeldAndroidReceipt(r,step,job,now),false);
 r.council.state="hold";
 r.council.reason=transportTimeout;
 assert.equal(canReadHeldAndroidReceipt(r,step,job,now),true);
 assert.equal(canReadHeldAndroidReceipt({...r,paused:true},step,job,now),false);
 assert.equal(canReadHeldAndroidReceipt(r,{...step,roundId:"a retired round"},job,now),false);
 assert.equal(canReadHeldAndroidReceipt(r,step,{...job,state:"uncertain"},now),false);
 assert.equal(canReadHeldAndroidReceipt(r,step,{...job,origin:{...job.origin!,runId:"another run"}},now),false);
 assert.equal(canReadHeldAndroidReceipt(r,step,job,now+60_000),false);
 r.council.rounds.at(-1)!.closed=started;
 assert.equal(canReadHeldAndroidReceipt(r,step,job,now),false);
});

test("held Android receipts keep independently routable jobs and give old requests a full inspection window", () => {
  const now = Date.now();
  const fixture = (id: string, role: "Vooy" | "Cue", serial: string, state: AndroidJob["state"] = "submitted") => {
    const project: ProjectRun = { ...run(), id, stages: [] };
    project.contest = { kind: "entry", key: id, deadline: new Date(now + 60_000).toISOString() };
    project.council = { track: "contest", state: "active", rounds: [], continuous: false, allowCode: false };
    openMeeting(project, "evidence", "공동 근거 확인", 1);
    const step = project.stages.find(row => row.role === role)!;
    const started = new Date(now - 30 * 60_000).toISOString();
    Object.assign(step, { status: "waiting", started });
    project.council.state = "hold";
    project.council.reason = transportTimeout;
    const job: AndroidJob = { id: step.id, role, body: "검토 요청", wireText: "", state, at: started,
      device: { serial, runtime: "app-player", package: role === "Vooy" ? "com.vooy.mobile" : "ai.manus.agents" },
      origin: { runId: id, stepId: step.id, title: project.title, from: "team" } };
    return { project, job };
  };
  const vooy = fixture("vooy", "Vooy", "127.0.0.1:15555");
  const cue = fixture("cue", "Cue", "127.0.0.1:6610");
  const unknown = fixture("unknown", "Cue", "127.0.0.1:6610", "uncertain");
  const runs = [cue.project, unknown.project, vooy.project];
  const jobs = [cue.job, unknown.job, vooy.job];
  const due = (checks: ReadonlyMap<string, number>) => heldAndroidReceipts(runs, jobs, checks, now)
    .map(({ job }) => [job.role, job.device?.serial, androidReplyInspectionBudget(job.role)]);
  assert.deepEqual(due(new Map([[cue.job.id, now - 5 * 60_000]])), [
    ["Vooy", "127.0.0.1:15555", 65_000], ["Cue", "127.0.0.1:6610", 20_000],
  ]);
  assert.deepEqual(due(new Map([[vooy.job.id, now - 600]])), [["Cue", "127.0.0.1:6610", 20_000]]);
  vooy.project.paused = true;
  assert.deepEqual(due(new Map()), [["Cue", "127.0.0.1:6610", 20_000]]);
});

test("an unrelated native evidence packet triggers one correlated follow-up without resending the original", async () => {
 const r=run();
 r.stages=[];
 r.council={track:"contest",state:"active",rounds:[],continuous:false,allowCode:false};
 openMeeting(r,"roles","원래 제안",1);
 r.council.sharedEvidenceAfter=r.council.rounds[0].id;
 openMeeting(r,"evidence","원본 검토 자료와 다른 업무 내용",1,"roles");
 const index=r.stages.findIndex(step=>step.roundId===r.council!.rounds.at(-1)!.id&&step.role==="Cue");
 const step=r.stages[index], at=new Date().toISOString();
 const packet=(nonce:string,body:string)=>`AH-DONE ${step.id} Cue\nrequest_id: ${nonce}\n${body}\nAH-END`;
 const initial:AndroidJob={id:step.id,role:"Cue",state:"reply",origin:{runId:r.id,stepId:step.id,title:r.title,from:"team"},
  at,replyAt:at,wireText:"",body:"original",reply:packet(step.id,"오늘의 다른 프로젝트 점검"),
  device:{runtime:"desktop",serial:"127.0.0.1:6610",package:"ai.manus.agents"}};
 const jobs=new Map([[initial.id,initial]]), sends:AndroidJob[]=[];
 const app={configured:()=>true,find:(_dir:string,id:string)=>jobs.get(id),reply:async(_dir:string,id:string)=>jobs.get(id)!,
  lock:async<T>(fn:()=>Promise<T>)=>fn(),send:async(_dir:string,id:string,role:AndroidJob["role"],body:string,origin?:AndroidJob["origin"])=>{
   const job:AndroidJob={id,role,body,origin,at,state:"submitted",wireText:"",device:initial.device};
   sends.push(job);jobs.set(id,job);return job;
  }};
 Object.assign(step,{status:"waiting",started:at,androidJobId:initial.id,androidContextIds:["original-context"]});
 assert.equal(completedAndroidContestReply(r,step,initial),undefined);
 assert.equal(completedAndroidContestReply(r,step,{...initial,reply:packet(step.id,"RISK: 원본의 적용 조건을 확인하지 못했습니다.")})?.status,"done");
 const followUp=await androidProjectStep("unused",r,index,app);
 assert.equal(followUp.status,"pending");
 assert.equal(followUp.androidEvidenceFollowUpOf,initial.id);
 assert.deepEqual(followUp.previousAndroidJobs,["original-context",initial.id]);
 assert.notEqual(followUp.androidJobId,initial.id);
 assert.equal(sends.length,0);
 Object.assign(step,followUp);
 r.paused=true;
 assert.equal((await androidProjectStep("unused",r,index,app)).status,"attention");
 assert.equal(sends.length,0);
 r.paused=false;
 const launched=await androidProjectStep("unused",r,index,app);
 assert.equal(launched.status,"waiting");
 Object.assign(step,launched);
 assert.equal(sends.length,1);
 const sent=sends[0];
 assert.match(sent.body,/VERIFIED:/);
 assert.ok(sent.body.includes(sent.id));
 assert.doesNotMatch(sent.body,/원본 검토 자료와 다른 업무 내용/);
 Object.assign(sent,{state:"reply",replyAt:at,reply:packet(initial.id,"VERIFIED: 오래된 회신")});
 assert.equal((await androidProjectStep("unused",r,index,app)).status,"attention");
 assert.equal(completedAndroidContestReply(r,step,sent),undefined);
 sent.reply=packet(sent.id,`request_id: ${initial.id}\nVERIFIED: 중복 번호`);
 assert.equal((await androidProjectStep("unused",r,index,app)).status,"attention");
 sent.reply=packet(sent.id,"정기 점검을 마쳤습니다.");
 const secondInvalid=await androidProjectStep("unused",r,index,app);
 assert.equal(secondInvalid.status,"attention");
 assert.equal(secondInvalid.androidEvidenceFollowUpOf,undefined);
 assert.equal(sends.length,1);
 sent.reply=packet(sent.id,"VERIFIED: 날짜와 자료 열을 공식 원본에 대조했습니다.");
 assert.equal((await androidProjectStep("unused",r,index,app)).status,"done");
});
test("reference delivery to a verified app is distinct from a real completed task or an uncertain send",()=>{
 const r=run(),step=r.stages[0],j={id:"reference",role:step.role,origin:{runId:r.id,stepId:step.id,title:r.title,from:"team"},state:"submitted",wireFormat:"readable",device:{runtime:"desktop",serial:"127.0.0.1:6610",package:"com.pickle.client"},detail:"실제 앱의 입력·전송 확인 · 서비스 답변 대기"} as AndroidJob;
 assert.equal(referenceDeliveredToApp(j,r,step),true);assert.equal(j.reply,undefined);
 for(const patch of [{state:"uncertain"},{state:"prepared"},{device:undefined},{wireFormat:undefined},{detail:"send clicked"},{origin:{...j.origin!,runId:"other"}},{reply:"usage limit reached"},{reply:"AUTOSS-ASK | approval"}])assert.equal(referenceDeliveredToApp({...j,...patch} as AndroidJob,r,step),false);
});
test("a foreground switch resumes a native request when its earlier reference is verified",()=>{
 const r=run(),step=r.stages[0];
 Object.assign(step,{status:"attention",transport:"android",androidContextIds:["part-1","part-2"],detail:`원문 자료 1/2 전달 · ${androidForegroundChanged}`});
 const first:AndroidJob={id:"part-1",role:step.role,body:"reference",wireText:"reference",at:"now",origin:{runId:r.id,stepId:step.id,title:r.title,from:"team"},state:"reply",reply:"AH-CONTEXT-OK part-1"};
 const unknown:AndroidJob={...first,id:"part-2",state:"uncertain",reply:undefined,detail:"Result unknown"};
 assert.equal(recoverableAndroidForeground(r,step,[first]),true);
 assert.equal(recoverableAndroidForeground(r,step,[first,unknown]),false);
 assert.equal(recoverableAndroidForeground(r,{...step,quota:true},[first]),false);
 assert.equal(recoverableAndroidForeground(r,{...step,detail:"Sign in"},[first]),false);
 assert.equal(recoverableAndroidForeground(r,step,[{...first,origin:{...first.origin!,runId:"other"}}]),false);
});
test("verified reference delivery starts the same task once when the last acknowledgement is unavailable",async()=>{
 const r=run();r.brief="실제 참고 문장입니다.\n".repeat(600);Object.assign(r.stages[0],{role:"Cue",messageVersion:2});
 const jobs=new Map<string,AndroidJob>(),sent:string[]=[],read:string[]=[];
 const t={configured:()=>true,find:(_d:string,id:string)=>jobs.get(id),lock:async<T>(f:()=>Promise<T>)=>f(),
  send:async(_d:string,id:string,role:AndroidJob["role"],body:string,origin?:AndroidJob["origin"])=>{const j={id,role,body,origin,wireText:body,wireFormat:"readable",device:{runtime:"desktop",serial:"127.0.0.1:6610",package:"ai.manus.agents"},state:"submitted",at:new Date().toISOString(),detail:"실제 앱의 입력·전송 확인 · 서비스 답변 대기"} as AndroidJob;jobs.set(id,j);sent.push(id);return j;},
  reply:async(_d:string,id:string)=>{read.push(id);return jobs.get(id)!;}};
 let result;
 for(let i=0;i<20;i++){result=await androidProjectStep("unused",r,0,t);if(read.length)break;}
 assert.ok(sent.length>1);assert.ok(!sent.includes(r.stages[0].id));assert.deepEqual([...new Set(read)],[sent.at(-1)]);assert.equal(result!.status,"waiting");
 const last=jobs.get(sent.at(-1)!)!;
 last.at=new Date(Date.now()-6*60_000).toISOString();
 last.state="uncertain";
 await androidProjectStep("unused",r,0,t);assert.equal(sent.includes(r.stages[0].id),false);
 last.state="submitted";
 result=await androidProjectStep("unused",r,0,t);assert.equal(sent.at(-1),r.stages[0].id);assert.equal(result.status,"waiting");
 assert.equal(last.reply,undefined);
 await androidProjectStep("unused",r,0,t);assert.equal(sent.filter(id=>id===r.stages[0].id).length,1);
 const root=jobs.get(r.stages[0].id)!;root.state="reply";root.reply=`AH-DONE ${root.id} Cue\nactual work result\nAH-END`;
 result=await androidProjectStep("unused",r,0,t);assert.equal(result.status,"done");assert.equal(result.result,"actual work result");
});
test("Cue's input limit preserves all Unicode context and acknowledges every part before execution",async()=>{
 const body=("긴 자료 😊 \"quoted\"\n").repeat(700),id="12345678-1234-1234-1234-123456789abc",parts=nativeContextParts(id,body);
 assert.ok(parts.length>1);assert.deepEqual(parts,nativeContextParts(id,body));
 assert.equal(parts.map(part=>part.body.split("Reference text follows:\n")[1]).join(""),body);
 for(const part of parts){assert.ok(androidWireText(part.id,part.body,true).length<=3000);assert.equal(part.body.includes(`AH-CONTEXT-OK ${part.id}`),false);}
 assert.notEqual(parts[0].id,nativeContextParts(id,body+"changed")[0].id);
 const idsBody=('line '+id+'\n').repeat(150),idsParts=nativeContextParts(id,idsBody);
 assert.equal(idsParts.map(part=>part.body.split("Reference text follows:\n")[1]).join(""),idsBody);
 for(const part of idsParts)assert.match(part.body.split("Reference text follows:\n")[1],new RegExp(`^(?:line ${id}\\n)+$`));
 const r=run();r.brief=body;r.stages[0].role="Cue";
 const jobs=new Map<string,AndroidJob>(),sent:string[]=[];
 const t={configured:()=>true,find:(_dir:string,key:string)=>jobs.get(key),send:async(_dir:string,key:string,role:AndroidJob["role"],text:string)=>{sent.push(key);const job={id:key,role,body:text,wireText:"",state:"submitted",at:"now"} as AndroidJob;jobs.set(key,job);return job;},reply:async(_dir:string,key:string)=>{const job=jobs.get(key)!;if(job.state==="uncertain")return job;return {...job,state:"reply" as const,reply:`AH-CONTEXT-OK ${key}`};},lock:async<T>(action:()=>Promise<T>)=>action()};
 let result=await androidProjectStep("unused",r,0,t);assert.equal(sent.includes("step-id"),false);
 const first=sent[0];jobs.get(first)!.state="uncertain";
 result=await androidProjectStep("unused",r,0,t);assert.equal(result.status,"attention");assert.equal(sent.length,1);
 jobs.get(first)!.state="reply";jobs.get(first)!.reply=`AH-CONTEXT-OK ${first}`;
 for(let tick=0;tick<32 && !sent.includes("step-id");tick++)result=await androidProjectStep("unused",r,0,t);
 assert.equal(sent.at(-1),"step-id");assert.equal(new Set(sent).size,sent.length);assert.equal(result.status,"waiting");
 assert.match(jobs.get("step-id")!.body,/now perform that original project request/);
});
test("a complete parent result on the final delivered context does not send the task a second time",async()=>{
 const r=run(),root="12345678-1234-1234-1234-123456789abc";
 r.brief="긴 실제 자료\n".repeat(700);
 Object.assign(r.stages[0],{id:root,role:"Cue",messageVersion:2});
 const jobs=new Map<string,AndroidJob>(),sent:string[]=[];
 const t={configured:()=>true,find:(_dir:string,id:string)=>jobs.get(id),
 send:async(_dir:string,id:string,role:AndroidJob["role"],body:string,origin?:AndroidJob["origin"])=>{
   const job={id,role,body,origin,state:"submitted" as const,at:"now",wireText:"",wireFormat:"readable" as const};jobs.set(id,job);sent.push(id);return job;
 },reply:async(_dir:string,id:string)=>{
   const j=jobs.get(id)!;j.state="reply";j.replyAt="later";
   j.reply=j.body.includes(`최종 회신은 첫 줄 AH-DONE ${root} Cue,`)?`AH-DONE ${root} Cue\nrequest_id: ${root}\n실제 제안\nAH-END`:`AH-CONTEXT-OK ${id}`;
   return j;
 },lock:async<T>(action:()=>Promise<T>)=>action()};
 let result;
 for(let i=0;i<20;i++){
   result=await androidProjectStep("unused",r,0,t);
   if(result.status==="done")break;
 }
 assert.equal(result?.status,"done");
 assert.match(result!.result!,/실제 제안/);
 assert.equal(sent.includes(root),false);
 assert.ok(sent.length>1);
 assert.equal(result?.androidJobId,sent.at(-1));
});
test("existing mail conversations never switch transport or duplicate delivery",()=>{
 const r=run();assert.equal(usesNativeProjectStep(r,r.stages[0]),true);
 r.stages[0].threadId="already-sent";assert.equal(usesNativeProjectStep(r,r.stages[0]),false);
 r.mode="mail";delete r.stages[0].threadId;assert.equal(usesNativeProjectStep(r,r.stages[0]),false);
});
test("a paused native reference resumes the same verified draft once", async () => {
 const r=run();
 r.brief="긴 실제 대조 자료입니다.\n".repeat(780);
 const step=r.stages[0];
 Object.assign(step,{role:"Vooy",messageVersion:2});
 const jobs=new Map<string,AndroidJob>();
 const writes:string[]=[];
 const submits:string[]=[];
 const transport={
   configured:()=>true,find:(_dir:string,id:string)=>jobs.get(id),
   lock:async<T>(action:()=>Promise<T>)=>action(),
   send:async(_dir:string,id:string,role:AndroidJob["role"],body:string,origin?:AndroidJob["origin"])=>{
     const job:AndroidJob={id,role,body,origin,wireText:body,state:"prepared",at:"now"};
     jobs.set(id,job);writes.push(id);return job;
   },
   submit:async(_dir:string,id:string)=>{
     const job=jobs.get(id)!;
     submits.push(id);
     job.state="submitted";
     return job;
   },
   reply:async(_dir:string,id:string)=>jobs.get(id)!,
 };
 assert.equal((await androidProjectStep("unused",r,0,transport)).status,"waiting");
 assert.equal((await androidProjectStep("unused",r,0,transport)).status,"waiting");
 await androidProjectStep("unused",r,0,transport);
 assert.equal(writes.length,1);
 assert.deepEqual(submits,writes);
 assert.notEqual(writes[0],step.id);
});
test("Cue's actual plan is included in the peer native request",async()=>{
 const r=run();r.stages.unshift({id:"plan",role:"Cue",phase:"plan",work:"배정",status:"done",result:"REAL_CUE_PLAN: evidence first"});
 Object.assign(r.stages[1],{phase:"contribution",turnId:"turn"});r.stages[0].turnId="turn";
 const t=transport();const result=await androidProjectStep("unused",r,1,t);
 assert.equal(result.status,"waiting");assert.equal(result.transport,"android");assert.equal(t.stats().sends,1);
 assert.match(t.stats().text,/REAL_CUE_PLAN: evidence first/);assert.match(t.stats().text,/AH-DONE step-id Pickle/);
 assert.match(t.stats().text,/Do not look them up in your provider's agent list/);
});
test("an unwrapped Cue plan requires every actual recipient on the same project and request",async()=>{
 const r=run(), peers=["Pickle","Vooy","Dot","Instinct","Poke"] as const;
 r.stages=[{id:"plan-id",turnId:"t",role:"Cue",phase:"plan",work:"배정",status:"waiting"}, ...peers.map(role=>({id:role,turnId:"t",role,phase:"contribution" as const,work:"review",status:"pending" as const}))];
 const lines=peers.map(role=>"[TO:"+role+"] Review one criterion independently.");
 const job:AndroidJob={id:"plan-id",role:"Cue",body:"업무 배정",wireText:"",at:"now",state:"reply",origin:{runId:r.id,from:"owner",title:r.title}};
 const check=(rows:string[],nonce="plan-id",origin=job.origin)=>androidProjectStep("unused",r,0,transport({...job,origin,reply:[...rows,"request_id: "+nonce].join("\n")}));
 assert.equal((await check(lines)).status,"done");
 assert.equal((await check([...lines.slice(0,-1),lines[0]])).status,"attention");
 assert.equal((await check(lines,"another-request")).status,"attention");
 assert.equal((await check(lines,"plan-id",{...job.origin!,runId:"other"})).status,"attention");
});
test("a native receipt alone cannot complete a project or resend an uncertain action",async()=>{
 const r=run(),job={id:"step-id",role:"Pickle",body:"",wireText:"",at:"now",state:"uncertain"} as AndroidJob;
 const t=transport(job);const result=await androidProjectStep("unused",r,0,t);
 assert.equal(result.status,"attention");assert.equal(t.stats().sends,0);assert.equal(t.stats().reads,1);
 const ack=transport({...job,state:"reply",reply:"Received step-id"});
 assert.equal((await androidProjectStep("unused",r,0,ack)).status,"attention");
});

test("fresh native requests use the configured limit and reconstruct every character", () => {
 const id="12345678-1234-1234-1234-123456789abc";
 const body=("실제 검토 자료 😊 percent 20% · https://contest.example/rules\n").repeat(254);
 const previous=nativeContextParts(id,body,3000,true,true,true);
 const packed=nativeContextParts(id,body,3000,true,true);
 assert.ok(packed.length<previous.length);
 assert.notEqual(packed[0].id,previous[0].id);
 assert.equal(packed.map(part=>part.body.slice(part.body.indexOf("\n\n")+2)).join(""),body);
 for(const part of packed)assert.ok(readableAndroidText(part.id,part.body).length<=3000);
 const ascii=nativeContextParts(id,body,8000,false,false);
 assert.equal(ascii.map(part=>part.body.split("Reference text follows:\n")[1]).join(""),body);
 for(const part of ascii)assert.ok(androidWireText(part.id,part.body,false).length<=8000);
});

test("a saved legacy part survives upgrade before or after the project records its IDs",async () => {
 const r=run(),step=r.stages[0];
 r.brief="이전 요청에 저장된 자료 · 검증 근거를 확인해 주세요\n".repeat(250);
 Object.assign(step,{role:"Cue",messageVersion:2});
 const packet=`최종 회신은 첫 줄 AH-DONE ${step.id} Cue, 다음 줄부터 실제 결과, 마지막 줄 AH-END 형식으로 작성하세요. request_id ${step.id}도 실제 결과 안에 포함하세요. 단순 수신 확인은 완료가 아닙니다.`;
 const original=["AUTOSS Hub가 Cue에게 전달하는 요청입니다.",makeHandoff(r,0),packet].join("\n\n");
 const legacy=nativeContextParts(step.id,original,3000,true,true,true);
 for(const recorded of [false,true]){
  step.androidContextIds=recorded?legacy.map(part=>part.id):undefined;
  const first:AndroidJob={...legacy[0],role:"Cue",at:"now",state:"reply",wireText:"",
   origin:{runId:r.id,stepId:step.id,title:r.title,from:"owner"},reply:"AH-CONTEXT-OK "+legacy[0].id};
  const jobs=new Map([[first.id,first]]), sent:string[]=[];
  const result=await androidProjectStep("unused",r,0,{
   configured:()=>true,find:(_dir,id)=>jobs.get(id),
   lock:async<T>(work:()=>Promise<T>)=>work(),
   send:async(_dir,id,role,body)=>{sent.push(id);return {id,role,body,at:"now",state:"submitted",wireText:""};},
   reply:async(_dir,id)=>jobs.get(id)!,
  });
  assert.deepEqual(sent,[legacy[1].id]);
  assert.deepEqual(result.androidContextIds,legacy.map(part=>part.id));
 }
});

test("stale confirmed contest replies yield the device more often while preserving their request",async()=>{
 const r=run(), step=r.stages[0];
 r.contest={kind:"entry",key:"contest"};
 const flags: (boolean|undefined)[]=[];
 const check=(age:number)=>{
   const job:AndroidJob={id:step.id,role:step.role,body:"same request",wireText:"",state:"submitted",at:new Date(Date.now()-age).toISOString()};
   const t=transport(job);
   return androidProjectStep("unused",r,0,{...t,reply:async(_dir,id,interactive)=>{
     assert.equal(id,step.id);
     flags.push(interactive);
     return job;
   }});
 };
 const current=await check(30_000), start=Date.now(), stale=await check(15*60_000);
 assert.deepEqual(flags,[true,true]);
 assert.equal(stale.androidJobId,step.id);
 assert.equal(stale.status,"waiting");
 assert.ok(stale.nextCheck!>=start+30_000);
 assert.ok(stale.nextCheck!>current.nextCheck!);
});
test("an ambiguous visible-send boundary keeps reading without repeating the action",async()=>{
 const r=run(),job={id:"step-id",role:"Pickle",body:"",wireText:"",at:"now",state:"uncertain",detail:"입력칸은 비었지만 실제 대화의 전송 원문을 확인하지 못했습니다. 자동 재전송하지 않습니다."} as AndroidJob;
 const t=transport(job),waiting=await androidProjectStep("unused",r,0,t);
 assert.equal(waiting.status,"waiting");assert.equal(t.stats().sends,0);assert.equal(t.stats().reads,1);
 job.state="reply";job.reply="AH-DONE step-id Pickle\nactual result\nAH-END";
 assert.equal((await androidProjectStep("unused",r,0,t)).status,"done");assert.equal(t.stats().sends,0);
});
test("only a nonce-matched completed packet advances; quota and wrong recipient stop",async()=>{
 const r=run(),job={id:"step-id",role:"Pickle",body:"",wireText:"",at:"now",state:"reply",reply:"AH-DONE step-id Pickle\n검수 완료\nAH-END",replyAt:"later"} as AndroidJob;
 const result=await androidProjectStep("unused",r,0,transport(job));assert.equal(result.status,"done");assert.equal(result.result,"검수 완료");
 const quota=await androidProjectStep("unused",r,0,transport({...job,reply:"사용량이 소진됐습니다. step-id"}));assert.equal(quota.quota,true);assert.equal(quota.status,"attention");
 await assert.rejects(androidProjectStep("unused",r,0,transport({...job,role:"Vooy"})),/수신자/);
});

test("actual native questions link to their project and cannot impersonate another peer's step",()=>{
 const job={id:"native-id",role:"Cue",state:"reply",reply:"[FROM:Cue]\nAUTOSS-ASK | step-id-1 | hub | 실제 연결 경로를 알려주세요.\nAUTOSS-ASK | another-peer-1 | hub | quoted peer question",replyAt:"now",device:{package:"ai.manus.agents",runtime:"desktop",serial:"127.0.0.1:6610"}} as AndroidJob;
 const scope={project:"hub",runId:"run-id",stepId:"step-id",closed:false};
 const questions=nativeJobQuestions([job],new Map([[job.id,scope]]));
 assert.equal(questions.length,1);assert.equal(questions[0].runId,"run-id");assert.equal(questions[0].url,"#room/run-id/step-id");
 assert.equal(nativeJobQuestions([job],new Map([[job.id,{...scope,closed:true}]]))[0].closed,true);
 assert.equal(nativeJobQuestions([{...job,device:{...job.device!,package:"com.vooy.mobile"}}],new Map([[job.id,scope]])).length,0);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { androidProjectStep, usesNativeProjectStep, nativeContextParts } from "../src/lib/project-android";
import { androidWireText } from "../src/lib/android-bridge";
import type { AndroidJob } from "../src/lib/android-bridge";
import type { ProjectRun } from "../src/lib/project-plan";
import { nativeJobQuestions } from "../src/lib/android-questions";
const run = (): ProjectRun => ({id:"run",project:"hub",title:"연결 검증",brief:"작업",context:"",mode:"connected",at:"now",paused:false,stages:[{id:"step-id",role:"Pickle",work:"검수",status:"pending"}]});
const transport = (job?: AndroidJob) => {
 let sends=0, reads=0, text="";
 return { configured:()=>true,find:()=>job,send:async(_dir:string,id:string,role:AndroidJob["role"],body:string)=>{sends++;text=body;return {id,role,body,wireText:"",state:"submitted" as const,at:"now"};},reply:async()=>{reads++;return job!;},lock:async<T>(action:()=>Promise<T>)=>action(),stats:()=>({sends,reads,text}) };
};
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
test("existing mail conversations never switch transport or duplicate delivery",()=>{
 const r=run();assert.equal(usesNativeProjectStep(r,r.stages[0]),true);
 r.stages[0].threadId="already-sent";assert.equal(usesNativeProjectStep(r,r.stages[0]),false);
 r.mode="mail";delete r.stages[0].threadId;assert.equal(usesNativeProjectStep(r,r.stages[0]),false);
});
test("Cue's actual plan is included in the peer native request",async()=>{
 const r=run();r.stages.unshift({id:"plan",role:"Cue",phase:"plan",work:"배정",status:"done",result:"REAL_CUE_PLAN: evidence first"});
 Object.assign(r.stages[1],{phase:"contribution",turnId:"turn"});r.stages[0].turnId="turn";
 const t=transport();const result=await androidProjectStep("unused",r,1,t);
 assert.equal(result.status,"waiting");assert.equal(result.transport,"android");assert.equal(t.stats().sends,1);
 assert.match(t.stats().text,/REAL_CUE_PLAN: evidence first/);assert.match(t.stats().text,/AH-DONE step-id Pickle/);
 assert.match(t.stats().text,/Do not look them up in your provider's agent list/);
});
test("a native receipt alone cannot complete a project or resend an uncertain action",async()=>{
 const r=run(),job={id:"step-id",role:"Pickle",body:"",wireText:"",at:"now",state:"uncertain"} as AndroidJob;
 const t=transport(job);const result=await androidProjectStep("unused",r,0,t);
 assert.equal(result.status,"attention");assert.equal(t.stats().sends,0);assert.equal(t.stats().reads,1);
 const ack=transport({...job,state:"reply",reply:"Received step-id"});
 assert.equal((await androidProjectStep("unused",r,0,ack)).status,"attention");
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

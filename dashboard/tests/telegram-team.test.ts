import {test} from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync,writeFileSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {createTelegramPoller,telegramState,parseTelegramCommand} from "../src/lib/telegram-hub";
import {discussionPlan,telegramDiscussionPlan} from "../src/lib/discussion";
import {activeSteps,makeHandoff,type ProjectRun} from "../src/lib/project-plan";
import {members} from "../src/lib/kirio";
function fixture(){
 const dir=mkdtempSync(join(tmpdir(),"kirio-team-test-"));
 const write=(name:string,data:unknown)=>writeFileSync(join(dir,name),JSON.stringify(data));
 write("telegram-hub.json",{enabled:true,generation:"a",username:"testbot",owner:77,requests:[]});
 return {dir,write,close(){assert.ok(resolve(dir).startsWith(resolve(tmpdir())+requireSeparator()));rmSync(dir,{recursive:true,force:true});}};
}
function requireSeparator(){return process.platform==="win32"?"\\":"/";}
const update=(id:number,text:string,chat=77,from=77,topic?:number)=>({update_id:id,message:{message_id:id,text,from:{id:from},chat:{id:chat,type:chat<0?"supergroup":"private"},...(topic?{message_thread_id:topic}:{})}});
function teamRun(id:string):ProjectRun{
 return {id,project:"hub",title:"Team",mode:"connected",at:new Date().toISOString(),brief:"한 가지 후보를 정해 주세요.",context:"",contextKind:"project",telegramTeam:true,paused:false,
 turns:[{id,brief:"한 가지 후보를 정해 주세요.",roles:members,at:new Date().toISOString()}],
 stages:discussionPlan(members).map((s,i)=>({...s,id:"step-"+i,turnId:id,messageVersion:2,status:"pending"}))};
}
test("Telegram review round waits for all proposals and shares actual peer work before final synthesis",()=>{
 const run=teamRun("review");run.stages=telegramDiscussionPlan(members).map((s,i)=>({...s,id:"review-"+i,turnId:run.id,status:"pending",messageVersion:2}));
 assert.equal(run.stages.length,12);assert.equal(activeSteps(run)[0].phase,"plan");
 run.stages[0].status="done";run.stages[0].result="실제 배정";
 assert.equal(activeSteps(run).length,5);
 for(const step of run.stages.filter(s=>s.phase==="contribution")){step.status="done";step.result=step.role+"의 독립 작업 결과";}
 assert.equal(activeSteps(run).length,5);assert.ok(activeSteps(run).every(s=>s.phase==="review"));
 for(const step of run.stages.filter(s=>s.phase==="review")){
  const prompt=makeHandoff(run,run.stages.indexOf(step));
  for(const peer of members.filter(r=>r!=="Cue"))assert.ok(prompt.includes(peer+"의 독립 작업 결과"));
  step.result=step.role+"의 동료 검토 결과";step.status="done";
 }
 assert.equal(activeSteps(run).length,1);assert.equal(activeSteps(run)[0].phase,"synthesis");
 const final=makeHandoff(run,11);for(const peer of members.filter(r=>r!=="Cue")){assert.ok(final.includes(peer+"의 동료 검토 결과"));assert.ok(final.includes(peer+"의 독립 작업 결과"));}
});
test("team collaboration passes actual assignments to peers and all five replies to synthesis",()=>{
 assert.deepEqual(parseTelegramCommand("/team@KirioBot 안건"),{role:"Team",brief:"안건"});
 const run=teamRun("r");assert.deepEqual(activeSteps(run).map(s=>s.role),["Cue"]);
 run.stages[0].status="done";run.stages[0].result="실제 Cue 배정문";
 assert.equal(activeSteps(run).length,5);
 for(let i=1;i<6;i++){
  const body=makeHandoff(run,i);assert.match(body,/실제 Cue 배정문/);
  assert.doesNotMatch(body,/다른 동료의 실제 답변/);
  run.stages[i].result="다른 동료의 실제 답변 "+run.stages[i].role;
  run.stages[i].status="done";
 }
 assert.equal(activeSteps(run)[0].phase,"synthesis");
 const final=makeHandoff(run,6);
 for(const role of members.filter(r=>r!=="Cue"))assert.ok(final.includes("다른 동료의 실제 답변 "+role));
 run.stages[6].status="done";assert.equal(activeSteps(run).length,0);
});
test("team acknowledgement precedes service results; every real step is forwarded exactly once, including after restart",async()=>{
 const f=fixture();let updates=[update(1,"/team 안건")];const sent:any[]=[];let run:ProjectRun;
 const io={token:async()=>"fake",call:async(_key:string,method:string,payload?:object)=>{if(method==="getUpdates")return updates;sent.push({method,...payload});return {};}};
 try{
  let poll=createTelegramPoller(f.dir,(id,role)=>{assert.equal(role,"Team");run=teamRun(id);f.write("projects.json",[run]);},io);
  await poll();assert.equal(sent.length,1);assert.match(sent[0].text,/접수/);assert.equal(sent[0].reply_parameters.message_id,1);
  updates=[];
  for(let i=0;i<7;i++){
   run!.stages[i].status="done";run!.stages[i].result="실제 서비스 답변 "+i;f.write("projects.json",[run!]);
   if(i===3)poll=createTelegramPoller(f.dir,()=>assert.fail("must not launch again"),io);
   await poll();await poll();
   assert.equal(sent.length,i+2);
  }
  assert.equal(telegramState(f.dir).requests[0].state,"sent");
  assert.match(sent.at(-1).text,/Cue.*최종 종합/);
 }finally{f.close();}
});
test("long polling never holds up an already completed reply",async()=>{
 const f=fixture();let resolveUpdates!:(value:unknown[])=>void;let requested!:(value?:unknown)=>void;const entered=new Promise(r=>requested=r);const sent:any[]=[];
 try{
  f.write("telegram-hub.json",{enabled:true,generation:"a",owner:77,requests:[{id:"r",role:"Dot",state:"waiting"}]});
  f.write("projects.json",[{id:"r",stages:[{id:"s",role:"Dot",status:"done",result:"실제 답변"}]}]);
  const poll=createTelegramPoller(f.dir,()=>assert.fail(),{token:async()=>"fake",call:async(_key,method,payload)=>{
   if(method==="getUpdates"){assert.equal((payload as any).timeout,25);requested();return new Promise(r=>resolveUpdates=r);}
   sent.push(payload);return {};
  }});
  const receiving=poll(25);await entered;await poll.flush();
  assert.equal(sent.length,1);assert.equal(telegramState(f.dir).requests[0].state,"sent");
  resolveUpdates([]);await receiving;
 }finally{f.close();}
});
test("only owner-bound groups execute commands and replies stay in the same group topic",async()=>{
 const f=fixture();let updates=[update(1,"/bindgroup",-42,999),update(2,"/team ignored",-42),update(3,"/bindgroup@testbot",-42,77,5),update(4,"/team@otherbot ignored",-42),update(5,"/team actual",-42,77,5)];
 const sent:any[]=[],launched:any[]=[];
 try{
  const poll=createTelegramPoller(f.dir,(id,role,brief)=>{launched.push({id,role,brief});const r=teamRun(id);r.stages=r.stages.slice(0,1).map(s=>({...s,status:"done",result:"실제 팀 결과"}));f.write("projects.json",[r]);},
  {token:async()=>"fake",call:async(_k,m,p)=>{if(m==="getUpdates")return updates;sent.push(p);return {};}});
  await poll();assert.equal(launched.length,1);assert.equal(launched[0].brief,"actual");
  assert.deepEqual(telegramState(f.dir).groups,[-42]);
  assert.equal(sent.at(-1).chat_id,-42);assert.equal(sent.at(-1).message_thread_id,5);
  assert.equal(sent.at(-1).reply_parameters.message_id,5);
  updates=[update(6,"plain text in a different topic",-42,77,6)];await poll();assert.equal(launched.length,1);
 }finally{f.close();}
});
test("stop and resume control the current request without sending the work twice",async()=>{
 const f=fixture();let updates=[update(1,"/team task")];let launches=0;const controls:any[]=[];
 try{
  const poll=createTelegramPoller(f.dir,()=>{launches++;},{token:async()=>"fake",call:async(_k,m)=>m==="getUpdates"?updates:{}},(id,action)=>{controls.push({id,action});});
  await poll();updates=[update(2,"/stop")];await poll();assert.equal(telegramState(f.dir).requests[0].state,"paused");
  updates=[update(3,"/resume")];await poll();assert.equal(telegramState(f.dir).requests[0].state,"waiting");
  assert.deepEqual(controls.map(x=>x.action),["pause","resume"]);assert.equal(launches,1);
 }finally{f.close();}
});
test("token replacement during a reply cannot mutate the replacement connection",async()=>{
 const f=fixture();
 try{
  f.write("telegram-hub.json",{enabled:true,generation:"a",owner:77,requests:[{id:"r",role:"Dot",state:"waiting"}]});
  f.write("projects.json",[{id:"r",stages:[{id:"s",role:"Dot",status:"done",result:"actual"}]}]);
  const poll=createTelegramPoller(f.dir,()=>assert.fail(),{token:async()=>"fake",call:async(_k,m)=>{if(m==="sendMessage")f.write("telegram-hub.json",{enabled:true,generation:"b",owner:88,requests:[]});return [];}});
  await poll.flush();assert.equal(telegramState(f.dir).generation,"b");assert.equal(telegramState(f.dir).requests.length,0);
 }finally{f.close();}
});

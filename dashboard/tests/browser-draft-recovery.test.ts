import {test} from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync,rmSync,readFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {randomUUID} from "node:crypto";
import {runInNewContext} from "node:vm";
import {parseHTML} from "linkedom";
import {writeTeamJson} from "../src/lib/team-feed";
import {browserAutomationHeld,browserConfig,browserJobs,bindEgoBrowser,queueBrowserJob,browserPhase,egoExistingDraft,browserMaySend} from "../src/lib/browser-bridge";
import {createBusSession,enqueueOwnerMessage,claimBusMessage,busWireMessage,markBusDelivery,readBus} from "../src/lib/agent-message-bus";
import {parkBrowserDraft,reviewBrowserDraft,savedBrowserDrafts,restoreBrowserDraft} from "../src/lib/browser-draft-recovery";
import {egoScript,type EgoInput} from "../src/lib/ego-script";
function setup(){
 const dir=mkdtempSync(join(tmpdir(),"autoss-draft-recovery-")),target="https://web.whatsapp.com/";
 bindEgoBrowser(dir,7,{Dot:{url:"https://chatgpt.com/dots/test-dot",recipient:"Dot"},Instinct:{url:target,recipient:"Instinct"}});
 const session=createBusSession(dir,{id:randomUUID(),projectId:"hub",title:"초안 보존 검증",participants:["Instinct"]});
 const message=enqueueOwnerMessage(dir,session.id,"Instinct","기존 원문을 보존하는 검증",randomUUID());claimBusMessage(dir,message.id);
 queueBrowserJob(dir,{id:message.id,role:"Instinct",body:busWireMessage(message,session),origin:{runId:"bus:"+session.id,stepId:message.id,title:session.title}});
 browserPhase(dir,message.id,"attention",undefined,egoExistingDraft);markBusDelivery(dir,message.id,"attention",egoExistingDraft);
 let draft="request_id: "+randomUUID()+"\n이전 프로젝트의 원문\n한글·emoji 😊 $() ` 그대로";
 const original=draft,calls:string[]=[];
 const invoke=async(_dir:string,input:EgoInput)=>{
  assert.equal(browserAutomationHeld(dir),true);calls.push(input.action);
  if(input.action==="draft-park"){
   const saved=savedBrowserDrafts(dir)[0];assert.equal(saved.body,original);assert.equal(saved.state,"parking");
   assert.equal(input.expectedDraft,draft);draft="";
  }
  if(input.action==="draft-restore"){assert.equal(draft,"");draft=input.expectedDraft!;}
  return {ready:true,url:target,draft};
 };
 return {dir,target,message,original,calls,invoke,setDraft:(value:string)=>{draft=value;},getDraft:()=>draft,cleanup:()=>rmSync(dir,{recursive:true,force:true})};
}
test("a reviewed draft is flushed before clearing and the same unsent request resumes exactly once",async()=>{
 const f=setup();try{
  const id=randomUUID(),review=await reviewBrowserDraft(f.dir,f.message.id,id,f.invoke);
  assert.equal(review.body,f.original);assert.equal(f.getDraft(),f.original);
  assert.equal((await reviewBrowserDraft(f.dir,f.message.id,id,f.invoke)).id,id);
  f.setDraft("user edited this draft");await assert.rejects(parkBrowserDraft(f.dir,id,f.invoke),/바뀌/);
  assert.equal(f.calls.includes("draft-park"),false);assert.equal(f.getDraft(),"user edited this draft");
  f.setDraft(f.original);const saved=await parkBrowserDraft(f.dir,id,f.invoke);
  assert.equal(saved.state,"parked");assert.equal(browserJobs(f.dir)[0].state,"queued");
  assert.equal(readBus(f.dir).messages.length,1);assert.equal(readBus(f.dir).messages[0].delivery,"accepted");
  const before=f.calls.length;await parkBrowserDraft(f.dir,id,f.invoke);assert.equal(f.calls.length,before);
  assert.equal(browserAutomationHeld(f.dir),false);assert.equal(browserMaySend(f.dir,browserJobs(f.dir)[0]),true);
  await assert.rejects(restoreBrowserDraft(f.dir,id,f.invoke),/끝난 뒤/);
 }finally{f.cleanup();}
});
test("a lost park acknowledgement retains the original and reconciles an empty composer without clearing twice",async()=>{
 const f=setup();try{
  const id=randomUUID();await reviewBrowserDraft(f.dir,f.message.id,id,f.invoke);
  let lose=true;
  const invoke=async(dir:string,input:EgoInput)=>{const result=await f.invoke(dir,input);
   if(input.action==="draft-park"&&lose){lose=false;throw Error("lost acknowledgement");}return result;};
  await assert.rejects(parkBrowserDraft(f.dir,id,invoke),/lost acknowledgement/);
  assert.equal(savedBrowserDrafts(f.dir)[0].body,f.original);assert.equal(savedBrowserDrafts(f.dir)[0].state,"uncertain");
  assert.equal(browserJobs(f.dir)[0].state,"attention");assert.equal(f.getDraft(),"");
  await parkBrowserDraft(f.dir,id,invoke);assert.equal(f.calls.filter(a=>a==="draft-park").length,1);
  assert.equal(browserJobs(f.dir)[0].state,"queued");assert.equal(browserConfig(f.dir).manualUntil,undefined);
 }finally{f.cleanup();}
});
test("outgoing evidence and a changed recipient binding cannot be treated as an unsent draft",async()=>{
 const f=setup();try{
  const jobs=browserJobs(f.dir);jobs[0].outgoing={body:jobs[0].body,url:f.target,messageId:"actual-sent",at:new Date().toISOString()};
  writeTeamJson(f.dir,"browser-jobs.json",jobs);
  await assert.rejects(reviewBrowserDraft(f.dir,f.message.id,randomUUID(),f.invoke),/발송 전에/);
  delete jobs[0].outgoing;writeTeamJson(f.dir,"browser-jobs.json",jobs);
  const config=browserConfig(f.dir);config.bindings.Instinct!.recipient="Another person";writeTeamJson(f.dir,"browser-bridge.json",config);
  await assert.rejects(reviewBrowserDraft(f.dir,f.message.id,randomUUID(),f.invoke),/연결을 유지/);
  assert.equal(f.calls.length,0);assert.equal(browserAutomationHeld(f.dir),false);
 }finally{f.cleanup();}
});
test("the real draft script verifies Instinct, preserves changed drafts and never clicks Send",async()=>{
 const target="https://web.whatsapp.com/",dom=readFileSync("../browser-extension/dom.js","utf8");
 for(const scenario of [{name:"Instinct",expected:"old draft",manual:true,clears:1},
   {name:"Instinct",expected:"changed",manual:true,clears:0},{name:"Another person",expected:"old draft",manual:true,clears:0},
   {name:"Instinct",expected:"old draft",manual:false,clears:0}]){
  const {document}=parseHTML(`<div id="main"><span data-testid="conversation-info-header-chat-title">${scenario.name}</span><div data-testid="conversation-compose-box-input" contenteditable="true" aria-label="Instinct에 메시지를 입력하세요">old draft</div><button aria-label="보내기">Send</button></div>`);
  const context={document,location:{href:target},argument:undefined as unknown};let cleared=0,clicks=0;
  const page={url:async()=>target,evaluate:async(fn:Function|string,arg:unknown)=>{context.argument=arg;return runInNewContext(typeof fn==="string"?fn:`(${fn.toString()})(argument)`,context);},
   fill:async(_selector:string,value:string)=>{assert.equal(value,"");cleared++;document.querySelector("[contenteditable]")!.textContent=value;},click:async()=>{clicks++;}};
  const output:string[]=[];await runInNewContext('(async()=>{'+egoScript({spaceId:7,action:"draft-park",role:"Instinct",manualControl:scenario.manual,expectedDraft:scenario.expected,bindings:{Instinct:{url:target,recipient:"Instinct"}}},dom)+'})()',
   {listTaskSpaces:async()=>[{id:7,ownership:"agent"}],taskSpace:async()=>({tabs:async()=>[{label:'p1',url:target}],page:()=>page}),console:{log:(line:string)=>output.push(line)},process:{exitCode:0}});
  assert.equal(cleared,scenario.clears);assert.equal(clicks,0);
  assert.equal(document.querySelector("[contenteditable]")!.textContent,scenario.clears?"":"old draft");
 }
});

test("a blank contenteditable placeholder LF reconciles without losing nonempty draft whitespace",async()=>{
 const target="https://web.whatsapp.com/",dom=readFileSync("../browser-extension/dom.js","utf8");
 for(const original of ["\n"," \noriginal draft\n "]){
  const {document}=parseHTML('<div id="main"><span data-testid="conversation-info-header-chat-title">Instinct</span><div data-testid="conversation-compose-box-input" contenteditable="true" aria-label="Instinct에 메시지를 입력하세요"></div></div>');
  const editor=document.querySelector('[contenteditable]')!;
  Object.defineProperty(editor,'innerText',{get:()=>original});
  const context={document,location:{href:target},argument:undefined as unknown};
  const page={url:async()=>target,evaluate:async(fn:Function|string,arg:unknown)=>{context.argument=arg;return runInNewContext(typeof fn==='string'?fn:`(${fn.toString()})(argument)`,context);}};
  const output:string[]=[];
  await runInNewContext('(async()=>{'+egoScript({spaceId:7,action:'draft-read',role:'Instinct',manualControl:true,bindings:{Instinct:{url:target,recipient:'Instinct'}}},dom)+'})()',
   {listTaskSpaces:async()=>[{id:7,ownership:'agent'}],taskSpace:async()=>({tabs:async()=>[{label:'p1',url:target}],page:()=>page}),console:{log:(line:string)=>output.push(line)},process:{exitCode:0}});
  const result=JSON.parse(output[0].replace('AH_EGO_JSON ',''));
  assert.equal(result.draft,original==='\n'?'':original);
 }
});

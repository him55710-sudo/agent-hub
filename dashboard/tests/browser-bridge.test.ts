import {test} from "node:test";import assert from "node:assert/strict";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";import {tmpdir} from "node:os";import {join,resolve,sep} from "node:path";import {randomUUID} from "node:crypto";import {runInNewContext} from "node:vm";import {parseHTML} from "linkedom";import {createServer} from "node:net";import {WebSocket} from "ws";
import {pairBrowser,authorizeBrowser,bindBrowser,bindEgoBrowser,browserJobs,queueBrowserJob,browserPhase,browserReceive,browserMaySend,startBrowserBridge,configureBrowser,claimBrowserJob,browserPokePrivateState,selectExtensionJob} from "../src/lib/browser-bridge";
import type {BrowserJob} from "../src/lib/browser-bridge";
import {messengerEntries,messengerState,pokeTelegramWeb} from "../src/lib/messenger-replies";
import {projectMessengerReply} from "../src/lib/project-messenger";
import {dotRenderedLinkPattern} from "../src/lib/dot-outgoing";
import {browserProjectStep,usesBrowserProjectStep,browserProjectQuestions} from "../src/lib/project-browser";
import {projectServiceNote} from "../src/lib/project-notion";import {writeTeamJson} from "../src/lib/team-feed";import type {ProjectRun} from "../src/lib/project-plan";
const extensionId="abcdefghijklmnopabcdefghijklmnop",dotUrl="https://chatgpt.com/dots/d6a772f6-750f-4e43-89a6-6cc64768bc29~6aebaf1b7e84819db5d2f73f4426671f";
const parser:any={};runInNewContext(readFileSync(join(process.cwd(),"..","browser-extension","dom.js"),"utf8"),{globalThis:parser});const dom=parser.AgentHubBrowserDOM;
test("browser startup restores only mutually bound tabs and avoids reopening them in the same session", async () => {
 const profile={bindings:{Dot:{url:dotUrl},Instinct:{url:"https://web.whatsapp.com/"}},pokeReplies:{tabId:7}};
 const session:Record<string,unknown>={};
 const tabs=[{url:dotUrl,incognito:false}];
 const opened:string[]=[];
 const listener={addListener(){}};
 const chrome={
   runtime:{onMessage:listener,onInstalled:listener,onStartup:listener},
   alarms:{onAlarm:listener},
   storage:{
     local:{async get(keys:string|string[]){return Object.fromEntries((Array.isArray(keys)?keys:[keys])
       .map(key=>[key,(profile as Record<string,unknown>)[key]]));}},
     session:{async get(key:string){return {[key]:session[key]};},async set(value:object){Object.assign(session,value);}},
   },
   tabs:{
     async query(){return tabs;},
     async create({url,active}:{url:string;active:boolean}){assert.equal(active,false);opened.push(url);tabs.push({url,incognito:false});},
   },
 };
 const vmWorld:{chrome:typeof chrome; restore?: (targets:Record<string,string>)=>Promise<void>}={chrome};
 const script=readFileSync(join(process.cwd(),"..","browser-extension","background.js"),"utf8");
 runInNewContext(script+"\nglobalThis.restore=(targets)=>{const testSocket={};socket=testSocket;authenticated=true;return restoreBoundTabs(targets,testSocket);};",vmWorld);
 const contact="https://web.whatsapp.com/send?phone=15550101234";
 const approved={Dot:dotUrl,Instinct:"https://web.whatsapp.com/",Poke:pokeTelegramWeb,instinctContact:contact};
 await vmWorld.restore!({...approved,Instinct:"https://web.whatsapp.com/send?phone=123",Poke:"https://web.telegram.org/k/#other"});
 assert.deepEqual(opened,[]);
 await vmWorld.restore!(approved);
 assert.deepEqual(opened,[contact,approved.Poke]);
 tabs.splice(1);
 await vmWorld.restore!(approved);
 assert.equal(opened.length,2);
 delete session.restoredStartupTabs;
 await vmWorld.restore!({...approved,instinctContact:contact+"&text=not-a-draft"});
 assert.deepEqual(opened,[contact,approved.Poke,approved.Instinct,approved.Poke]);
});
test("a restored Instinct tab still requires the confirmed address and live conversation", async () => {
 const url="https://web.whatsapp.com/", contact=url+"send?phone=15550101234";
 const {document}=parseHTML('<div id="main"><header><span data-testid="conversation-info-header-chat-title">Instinct</span></header><div data-testid="conversation-compose-box-input" contenteditable="true" aria-label="Instinct에 메시지를 입력하세요"></div></div>');
 type Response={ok:boolean;url?:string;error?:string};
 type Listener=(message:object,sender:{id:string},reply:(value:Response)=>void)=>void;
 let listener:Listener|undefined;
 const context={document,location:{href:contact},AgentHubBrowserDOM:dom,
   chrome:{runtime:{id:extensionId,onMessage:{addListener(value:Listener){listener=value;}}}}};
 const content=readFileSync(join(process.cwd(),"..","browser-extension","content.js"),"utf8");
 runInNewContext(content,context);
 const inspect=(instinctContact:string)=>new Promise<Response>(reply=>listener!(
   {scope:"agent-hub-browser",action:"snapshot",role:"Instinct",url,instinctContact},{id:extensionId},reply));
 assert.equal((await inspect(contact)).url,url);
 assert.match((await inspect(url+"send?phone=15550101235")).error??"",/주소가 아닙니다/);
 document.querySelector("header span")!.textContent="Another contact";
 assert.match((await inspect(contact)).error??"",/다른 대화/);
});
test("Dot draft preserves paragraph text when innerText inserts a space inside the typed link", () => {
 const {document} = parseHTML('<div contenteditable="true" role="textbox" aria-label="메시지"><p>공동 증거(https://www.notion.so/original)</p><p><br></p><p>실제 요청</p></div>');
 const editor = document.querySelector('[contenteditable]')!;
 Object.defineProperty(editor, "innerText", { value: "공동 증거( https://www.notion.so/original)\n\n실제 요청" });
 assert.equal(dom.inspect(document,dotUrl,"Dot").draft, "공동 증거(https://www.notion.so/original)\n\n실제 요청");
});
test("Dot outgoing proof reconstructs rendered list numbers from actual DOM attributes",()=>{
 const {document}=parseHTML('<div contenteditable="true" role="textbox" aria-label="메시지"></div><article class="message-row self" data-message-id="owner"><div class="message-text"><p>실제 요청</p><ol start="3"><li>첫 항목</li><li value="7">다음 항목</li></ol><p>request_id: one</p></div></article>');
 const snapshot=dom.inspect(document,dotUrl,"Dot");
 const job={id:"one",role:"Dot",origin:{stepId:"one"},body:"실제 요청\n3. 첫 항목\n7. 다음 항목\nrequest_id: one"};
 assert.equal(dom.observe(snapshot,job).outgoing.id,"owner");assert.equal(dom.observe(snapshot,{...job,body:job.body+" missing actual text"}).outgoing,undefined);
});
test("a collapsed WhatsApp request is expanded for inspection and still requires its complete outgoing text",()=>{
 const prefix="확인할 원문 ".repeat(30).trim();
 const job={id:randomUUID(),body:prefix+" 이후에 식별번호를 확인합니다.",origin:{stepId:randomUUID()},role:"Instinct"};
 const row={id:"one",direction:"self",body:prefix+"… 더 알아보기"};
 assert.equal(dom.expandableRequest(row,job),true);
 assert.equal(dom.expandableRequest({...row,direction:"received"},job),false);
 assert.equal(dom.expandableRequest({...row,body:prefix+"…"},job),true);
 const longLink = prefix + " https://www.notion.so/original";
 assert.equal(dom.expandableRequest({...row,body:longLink.slice(0,-4)+" … 더 알아보기"},{...job,body:longLink}),true);
 assert.equal(dom.expandableRequest({...row,body:"다른 대화… 더 알아보기"},job),false);
 assert.equal(dom.observe({rows:[row]},job).outgoing,undefined);
 const range={direction:"self",body:"근거 ①~⑤ 전체"};
 assert.equal(dom.observe({rows:[range]},{...job,role:"Dot",body:"근거 ①\\~⑤ 전체"}).outgoing,range);
 assert.equal(dom.observe({rows:[range]},{...job,role:"Dot",body:"근거 ①\\~⑤ 전체와 추가 문장"}).outgoing,undefined);
 assert.equal(dom.observe({rows:[range]},{...job,role:"Instinct",body:"근거 ①\\~⑤ 전체"}).outgoing,undefined);
});
const fixture=()=>{const dir=mkdtempSync(join(tmpdir(),"agent-hub-browser-test-")),id=randomUUID();const run:ProjectRun={id:randomUUID(),project:"hub",title:"Actual browser transport contract",brief:"Synthetic transport test",context:"",mode:"connected",at:new Date().toISOString(),paused:false,stages:[{id,role:"Dot",work:"Synthetic result",status:"waiting",phase:"contribution"}]};writeTeamJson(dir,"projects.json",[run]);const {token}=pairBrowser(dir);assert.ok(authorizeBrowser(dir,token,extensionId));bindBrowser(dir,"Dot",dotUrl,"Dot");return{dir,id,run,token};};
function cleanup(dir:string){const absolute=resolve(dir);if(!absolute.startsWith(resolve(tmpdir())+sep)||!absolute.split(sep).at(-1)?.startsWith("agent-hub-browser-test-"))throw Error("Unexpected test path");rmSync(absolute,{recursive:true,force:true});}
test("VM rebind keeps the exact saved conversation and original request states", () => {
 const {dir,id,run}=fixture();
 const setting="AGENT_HUB_MIGRATE_EGO_JOBS", previous=process.env[setting];
 try {
  process.env[setting]="1";
  const target="https://web.whatsapp.com/";
  bindEgoBrowser(dir,1,{Dot:{url:dotUrl,recipient:"Dot"},Instinct:{url:target,recipient:"Instinct"}});
  const add=(role:"Dot"|"Instinct",state:BrowserJob["state"],stepId=randomUUID())=>{
   const body="original request_id: "+stepId;
   const job=queueBrowserJob(dir,{id:stepId,role,body,origin:{runId:run.id,stepId,title:run.title}});
   if(stepId!==id)run.stages.push({id:stepId,role,work:"original work",phase:"contribution",status:"waiting"});
   Object.assign(run.stages.find(step=>step.id===stepId)!,{browserJobId:stepId,started:job.at});
   return {...job,state};
  };
  const uncertain=add("Dot","sending",id),draft=add("Dot","prepared"),unsent=add("Dot","queued");
  const sent=add("Instinct","sent");
  sent.outgoing={body:sent.body,messageId:"outgoing",url:target,at:sent.at};
  writeTeamJson(dir,"browser-jobs.json",[uncertain,draft,unsent,sent,{...unsent,id:randomUUID()}]);
  writeTeamJson(dir,"projects.json",[run]);
  const {token}=pairBrowser(dir);
  bindBrowser(dir,"Dot",dotUrl,"Dot");
  assert.equal(browserJobs(dir)[0].driver,"ego");
  assert.ok(authorizeBrowser(dir,token,extensionId));
  bindBrowser(dir,"Dot","https://chatgpt.com/dots/unrelated","Dot");
  assert.equal(browserJobs(dir)[0].driver,"ego");
  bindBrowser(dir,"Dot",dotUrl,"Dot");
  bindBrowser(dir,"Instinct",target,"Instinct");
  const [observing,attention,queued,moved,unrelated]=browserJobs(dir);
  assert.deepEqual(observing,{...uncertain,state:"uncertain",driver:"extension"});
  assert.equal(browserMaySend(dir,observing),true);
  assert.throws(()=>browserPhase(dir,id,"sending"),/전송 단계/);
  assert.equal(attention.state,"attention");
  assert.equal(attention.driver,"extension");
  assert.deepEqual(queued,{...unsent,driver:"extension"});
  assert.deepEqual(moved,{...sent,driver:"extension"});
  assert.equal(unrelated.driver,"ego");
  assert.equal(browserReceive(dir,moved.id,{role:"Instinct",direction:"received",url:target,messageId:"agent",
    body:`[FROM:Instinct]\nAH-DONE ${moved.id} Instinct\nrequest_id: ${moved.id}\nActual reply\nAH-END`}).state,"reply");
 } finally {
  if(previous===undefined)delete process.env[setting]; else process.env[setting]=previous;
  cleanup(dir);
 }
});

test("the extension alternates new requests with the least recently observed same-role receipt", () => {
 const {dir,id,run}=fixture();
 try {
  const queued=queueBrowserJob(dir,{id,role:"Dot",body:`request_id: ${id}`,origin:{runId:run.id,stepId:id,title:run.title}});
  const first={...queued,id:randomUUID(),state:"uncertain" as const};
  const second={...queued,id:randomUUID(),state:"sent" as const};
  const jobs=[first,second,queued];
  assert.equal(selectExtensionJob(jobs,()=>true,new Map(),false),queued);
  assert.equal(selectExtensionJob(jobs,()=>true,new Map(),true),first);
  assert.equal(selectExtensionJob(jobs,()=>true,new Map([[first.id,5]]),true),second);
  assert.equal(selectExtensionJob(jobs,()=>true,new Map([[first.id,5]]),true,new Set([run.id])),queued);
  assert.equal(selectExtensionJob(jobs,()=>false,new Map(),false),first);
  assert.equal(selectExtensionJob([{...queued,state:"prepared"},...jobs],()=>true,new Map(),true)?.state,"prepared");
 } finally { cleanup(dir); }
});
test("WhatsApp pending text keeps the same request open until the provider acknowledges it",()=>{
 const {dir,id,run}=fixture();
 try {
  const target="https://web.whatsapp.com/",body=`request_id: ${id} original request`;
  run.stages[0].role="Instinct";
  writeTeamJson(dir,"projects.json",[run]);
  bindBrowser(dir,"Instinct",target,"Instinct");
  const job=queueBrowserJob(dir,{id,role:"Instinct",body,origin:{runId:run.id,stepId:id,title:run.title}});
  claimBrowserJob(dir,id);browserPhase(dir,id,"prepared");browserPhase(dir,id,"sending");
  const {document}=parseHTML(`<main id="main"><span data-testid="conversation-info-header-chat-title">Instinct</span><div data-testid="conversation-compose-box-input" contenteditable="true" aria-label="Instinct에 메시지를 입력하세요"></div><div data-id="outbound"><div data-pre-plain-text="[time] Owner: ">${body}</div><div data-testid="msg-meta"><span aria-label=" 대기 중 "></span></div></div></main>`);
  const observe=()=>dom.observe(dom.inspect(document,target,"Instinct"),job);
  const pending=observe();
  assert.equal(pending.outgoing,undefined);assert.equal(pending.pending.id,"outbound");
  const proof={body,messageId:pending.pending.id,url:target};
  browserPhase(dir,id,"sent",proof); // Mimic a release that already mistook the local bubble for a send.
  browserPhase(dir,id,"provider-pending",proof);
  const saved=browserJobs(dir)[0];
  assert.equal(saved.state,"uncertain");assert.equal(saved.outgoing,undefined);
  assert.equal(saved.providerPending?.messageId,"outbound");
  assert.equal(browserProjectStep(dir,run,0).browserSentAt,undefined);
  assert.match(browserProjectStep(dir,run,0).detail!,/WhatsApp 전송 대기/);
  document.querySelector('[aria-label=" 대기 중 "]')!.setAttribute('data-icon','msg-check');
  document.querySelector('[aria-label=" 대기 중 "]')!.setAttribute('aria-label','전송됨');
  assert.equal(observe().outgoing.id,"outbound");
  browserPhase(dir,id,"sent",proof);
  assert.equal(browserJobs(dir)[0].providerPending,undefined);
  assert.equal(browserJobs(dir)[0].outgoing?.messageId,"outbound");
 } finally {cleanup(dir);}
});
test("an expired daily scan cannot claim a new composer while its already prepared draft can finish",()=>{
 const {dir,id,run}=fixture();
 try {
  const job=queueBrowserJob(dir,{id,role:"Dot",body:"Existing draft",origin:{runId:run.id,stepId:id,title:run.title}});
  run.contest={kind:"scan",key:"2026-01-01"};
  writeTeamJson(dir,"projects.json",[run]);
  assert.equal(browserMaySend(dir,job),false);
  assert.equal(browserMaySend(dir,{...job,state:"prepared"}),true);
 } finally {cleanup(dir);}
});
test("a pause preserves a checked browser draft while still blocking the send",()=>{
 const {dir,id,run}=fixture();
 try {
  const job=queueBrowserJob(dir,{id,role:"Dot",body:"Original draft",origin:{runId:run.id,stepId:id,title:run.title}});
  claimBrowserJob(dir,id);
  run.paused=true;writeTeamJson(dir,"projects.json",[run]);
  browserPhase(dir,id,"prepared");
  assert.equal(browserJobs(dir)[0].state,"prepared");
  assert.throws(()=>browserPhase(dir,id,"sending"),/전송 근거/);
  assert.equal(browserJobs(dir)[0].body,job.body);
 } finally {cleanup(dir);}
});
test("Dot verifies observed link rewrites without accepting any changed URL or text",()=>{
 const {dir,id,run}=fixture();
 try {
  const first="https://event.example/rules",second="https://awards.example/final";
  const body=`확인 ([공식 요강](${first}), [이전 수상](${second}))등 제출 형식 검증\nrequest_id: ${id}`;
  const actual=`확인 ([공식 요강][${first}](${first})), [이전 수상]\\([${second}))등](${second})등) 제출 형식 검증\nrequest_id: ${id}`;
  const job=queueBrowserJob(dir,{id,role:"Dot",body,origin:{runId:run.id,stepId:id,title:run.title}});
  const pattern=dotRenderedLinkPattern(body);
  assert.ok(pattern);
  const row={id:"actual-self",direction:"self",body:actual};
  assert.equal(dom.observe({rows:[row]},job,pattern).outgoing,row);
  assert.equal(dom.observe({rows:[{...row,direction:"received"}]},job,pattern).outgoing,undefined);
  claimBrowserJob(dir,id);browserPhase(dir,id,"prepared");browserPhase(dir,id,"sending");
  for(const changed of [actual.replace(first,"https://wrong.example/"),actual.replace("형식 검증","형식 생략"),actual.replace(id,randomUUID())]){
    assert.equal(dom.observe({rows:[{...row,body:changed}]},job,pattern).outgoing,undefined);
    assert.throws(()=>browserPhase(dir,id,"sent",{url:dotUrl,messageId:row.id,body:changed}),/전송 근거/);
  }
  browserPhase(dir,id,"sent",{url:dotUrl,messageId:row.id,body:actual});
  assert.equal(browserJobs(dir)[0].outgoing?.body,actual);
  browserPhase(dir,id,"uncertain",undefined,"Temporary read timeout");
  const saved=browserJobs(dir)[0];
  assert.equal(saved.state,"sent");
  assert.equal(saved.outgoing?.body,actual);
  assert.match(browserProjectStep(dir,run,0).detail!,/발신 원문 확인/);
 } finally {cleanup(dir);}
});
const escape=(s:string)=>s.replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll("\n","<br>");
test("WhatsApp link preview titles are excluded before matching and expanding the real request",()=>{
 const prefix="AUTOSS 실제 업무 요청 ".repeat(20).trim(),id=randomUUID(),job={id,body:prefix+" complete body",role:"Instinct",origin:{stepId:id}};
 const {document}=parseHTML('<div id="main"><span data-testid="conversation-info-header-chat-title">Instinct</span><div contenteditable="true" data-testid="conversation-compose-box-input" aria-label="Instinct에 메시지를 입력하세요"></div><div data-id="owner"><div data-pre-plain-text="[time] Owner: "><div>www.notion.so<br>https://www.notion.so/example<br>www.notion.so</div><span data-testid="selectable-text">'+prefix+'… 더 알아보기</span></div></div></div>');
 const snapshot=dom.inspect(document,"https://web.whatsapp.com/","Instinct"),row=snapshot.rows[0];
 assert.equal(row.body,prefix+"… 더 알아보기");assert.equal(dom.expandableRequest(row,job),true);
 assert.equal(dom.observe(snapshot,job).outgoing,undefined);
 document.querySelector('span[data-testid="selectable-text"]')!.textContent=job.body;
 assert.equal(dom.observe(dom.inspect(document,"https://web.whatsapp.com/","Instinct"),job).outgoing.id,"owner");
 const content=document.querySelector('[data-pre-plain-text]')!;
 content.innerHTML='<div data-testid="link-preview-container">Notion preview</div><ol start="3"><li><span data-testid="selectable-text">first item</span></li><li><span data-testid="selectable-text">second item</span></li></ol>';
 assert.equal(dom.observe(dom.inspect(document,"https://web.whatsapp.com/","Instinct"),{...job,body:"3. first item\n4. second item"}).outgoing.id,"owner");
 content.innerHTML='<div data-testid="link-preview-container">Notion preview</div><span data-testid="selectable-text">'+prefix+'</span><div><span data-testid="selectable-text"> complete body</span></div>';
 assert.equal(dom.observe(dom.inspect(document,"https://web.whatsapp.com/","Instinct"),job).outgoing.id,"owner");
});
test("actual Dot DOM distinguishes the owner from Dot even though both use assistant-message",()=>{
 const id=randomUUID(),packet=`[FROM:Dot]\nAH-DONE ${id} Dot\nrequest_id: ${id}\nDOT_ACTUAL_OK\nAH-END`,body=`Do the test.\n${packet}`;
 const {document}=parseHTML(`<div role="textbox" contenteditable="true" aria-label="메시지"></div><article class="message-row self" data-message-id="owner"><div class="message-text" data-markdown-text-style="assistant-message">${escape(body)}</div></article><article class="message-row" data-dot-message="true" data-message-id="actual-dot"><div class="message-text" data-markdown-text-style="assistant-message">${escape(packet)}</div></article>`);
 const snapshot=dom.inspect(document,dotUrl,"Dot");const observed=dom.observe(snapshot,{id,body,role:"Dot",origin:{stepId:id}});assert.equal(observed.outgoing.id,"owner");assert.equal(observed.incoming.id,"actual-dot");
 document.querySelector('[data-message-id="actual-dot"]')!.remove();assert.equal(dom.observe(dom.inspect(document,dotUrl,"Dot"),{id,body,role:"Dot",origin:{stepId:id}}).incoming,undefined);
 assert.throws(()=>dom.inspect(document,"https://chatgpt.com/c/other-chat","Dot"),/주소/);
});
test("actual WhatsApp sender metadata excludes an owner's pasted completion packet and other contacts",()=>{
 const id=randomUUID(),body=`AH-DONE ${id} Instinct\nrequest_id: ${id}\nINSTINCT_ACTUAL_OK\nAH-END`;
 const {document}=parseHTML(`<div id="main"><header><span data-testid="conversation-info-header-chat-title">Instinct</span></header><div contenteditable="true" data-testid="conversation-compose-box-input" aria-label="Instinct에 메시지를 입력하세요"></div><div data-id="owner"><div data-pre-plain-text="[오전 9:58, 2026. 11. 25.] Owner: ">${escape(body)}</div></div><div data-id="peer"><div data-pre-plain-text="[오전 9:59, 2026. 11. 25.] Instinct: ">${escape(body)}</div></div></div>`);
 const found=dom.observe(dom.inspect(document,"https://web.whatsapp.com/","Instinct"),{id,body,role:"Instinct",origin:{stepId:id}});assert.equal(found.outgoing.id,"owner");assert.equal(found.incoming.id,"peer");
 const owner=document.querySelector('[data-id="owner"] [data-pre-plain-text]')!;
 owner.innerHTML='요청 ID: <em data-app-text-template="_${appText}_">_</em><em data-app-text-template="_${appText}_">_</em>';
 const restored=dom.inspect(document,"https://web.whatsapp.com/","Instinct");
 assert.equal(restored.rows.find((row:{id:string})=>row.id==="owner").body,"요청 ID: ______");
 document.querySelector("header span")!.textContent="Another contact";assert.throws(()=>dom.inspect(document,"https://web.whatsapp.com/","Instinct"),/다른 대화/);
});
test("pairing binds one extension and immutable requests preserve owner pause and existing mail routes",()=>{
 const {dir,id,run,token}=fixture();try{
  assert.equal(authorizeBrowser(dir,token,"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"),undefined);assert.equal(authorizeBrowser(dir,"A".repeat(43),extensionId),undefined);
  const request={id,role:"Dot" as const,body:`request_id: ${id}\nsynthetic request`,origin:{runId:run.id,stepId:id,title:run.title}},job=queueBrowserJob(dir,request);assert.equal(queueBrowserJob(dir,request).id,job.id);assert.equal(browserJobs(dir).length,1);assert.throws(()=>queueBrowserJob(dir,{...request,body:"changed"}),/바꿀/);
  assert.equal(browserMaySend(dir,job),true);configureBrowser(dir,"pause");assert.equal(browserMaySend(dir,job),false);configureBrowser(dir,"resume");assert.equal(browserMaySend(dir,job),true);
  assert.equal(usesBrowserProjectStep(dir,run,run.stages[0]),true);assert.equal(usesBrowserProjectStep(dir,run,{...run.stages[0],threadId:"already-sent-mail"}),false);
  writeTeamJson(dir,"mail-deliveries.json",[{id,role:"Dot",state:"uncertain"}]);assert.equal(usesBrowserProjectStep(dir,run,run.stages[0]),false);writeTeamJson(dir,"mail-deliveries.json",[]);
  assert.throws(()=>browserReceive(dir,id,{role:"Dot",direction:"received",url:dotUrl,body:`request_id: ${id}`,messageId:"fake"}),/発信|발신/);
  configureBrowser(dir,"disconnect");assert.equal(authorizeBrowser(dir,token,extensionId),undefined);
  const fresh={...run,stages:[{...run.stages[0],id:randomUUID()}]};assert.equal(usesBrowserProjectStep(dir,fresh,fresh.stages[0]),true);assert.equal(browserProjectStep(dir,fresh,0).status,"attention");
 }finally{cleanup(dir);}
});
test("a real WebSocket rejects website origins and advances only after outgoing and nonce-matched received evidence",async()=>{
 const {dir,id,run,token}=fixture(),listener=createServer();await new Promise<void>(resolve=>listener.listen(0,"127.0.0.1",resolve));const port=(listener.address() as any).port;await new Promise<void>(resolve=>listener.close(()=>resolve()));const oldPort=process.env.AGENT_HUB_LOCAL_PORT;process.env.AGENT_HUB_LOCAL_PORT=String(port-2);startBrowserBridge(dir);
 let client:WebSocket|undefined;
 try{
  await new Promise<void>((resolve,reject)=>{const denied=new WebSocket(`ws://127.0.0.1:${port}/agent-hub-browser`,{origin:"https://example.com"});denied.on("open",()=>{denied.close();reject(Error("Website origin was accepted"));});denied.on("unexpected-response",(request,response)=>{try{assert.equal(response.statusCode,401);resolve();}catch(error){reject(error);}finally{response.destroy();request.destroy();denied.terminate();}});denied.on("error",()=>{});});
  const body=`Synthetic request\nrequest_id: ${id}`,job=queueBrowserJob(dir,{id,role:"Dot",body,origin:{runId:run.id,stepId:id,title:run.title}});run.stages[0].browserJobId=id;run.stages[0].started=job.at;writeTeamJson(dir,"projects.json",[run]);
  client=new WebSocket(`ws://127.0.0.1:${port}/agent-hub-browser`,{origin:`chrome-extension://${extensionId}`});const queued:any[]=[],waiters:any[]=[];client.on("message",data=>{const value=JSON.parse(data.toString()),index=waiters.findIndex(w=>w.matches(value));if(index>=0){const waiter=waiters.splice(index,1)[0];clearTimeout(waiter.timer);waiter.resolve(value);}else queued.push(value);});
  const wait=(matches:(v:any)=>boolean)=>new Promise<any>((resolve,reject)=>{const index=queued.findIndex(matches);if(index>=0)return resolve(queued.splice(index,1)[0]);const waiter={matches,resolve,timer:setTimeout(()=>reject(Error("WebSocket proof timeout")),7000)};waiters.push(waiter);});
  await new Promise<void>((resolve,reject)=>{client!.once("open",resolve);client!.once("error",reject);});client.send(JSON.stringify({type:"auth",token}));await wait(v=>v.type==="authenticated");client.send(JSON.stringify({type:"pong",roles:{Dot:{ready:true,detail:"Synthetic DOM fixture",url:dotUrl}}}));await wait(v=>v.type==="job");
  const exchange=async(value:object)=>{const requestId=randomUUID();client!.send(JSON.stringify({...value,requestId}));return wait(v=>v.requestId===requestId);};
  assert.equal((await exchange({type:"phase",id,phase:"sending"})).type,"error");assert.equal((await exchange({type:"phase",id,phase:"prepared"})).type,"ack");assert.equal((await exchange({type:"phase",id,phase:"sending"})).type,"ack");assert.equal((await exchange({type:"phase",id,phase:"sent",proof:{body,messageId:"owner-message",url:dotUrl}})).type,"ack");
  const packet=`[FROM:Dot]\nAH-DONE ${id} Dot\nrequest_id: ${id}\nACTUAL_DOM_RESULT\nAH-END`,receipt={role:"Dot",direction:"received",body:packet,messageId:"dot-message",url:dotUrl};
  assert.equal((await exchange({type:"reply",id,receipt:{...receipt,body:packet.replaceAll(id,randomUUID())}})).type,"error");assert.equal(browserJobs(dir)[0].state,"sent");assert.equal((await exchange({type:"reply",id,receipt})).type,"ack");
  const patch=browserProjectStep(dir,run,0);assert.equal(patch.status,"done");assert.match(patch.result!,/ACTUAL_DOM_RESULT/);const step={...run.stages[0],...patch};assert.match(projectServiceNote(run,step)!.content,/개인 Dot 웹 대화/);assert.equal(projectServiceNote(run,{...step,result:"오너 인계문"}),undefined);
  assert.equal((await exchange({type:"reply",id,receipt:{...receipt,messageId:"later-quote"}})).type,"error");
 }finally{client?.terminate();const runtime=(globalThis as any).hubBrowserBridges.get(dir);clearInterval(runtime.timer);for(const peer of runtime.clients)peer.socket.terminate();await new Promise<void>(resolve=>runtime.server.close(()=>resolve()));(globalThis as any).hubBrowserBridges.delete(dir);if(oldPort===undefined)delete process.env.AGENT_HUB_LOCAL_PORT;else process.env.AGENT_HUB_LOCAL_PORT=oldPort;cleanup(dir);}
});
test("actual browser questions are tied to the current project and old clarification attempts remain closed",()=>{
 const {dir,id,run}=fixture();try{const job=queueBrowserJob(dir,{id,role:"Dot",body:`request_id: ${id}`,origin:{runId:run.id,stepId:id,title:run.title}});writeTeamJson(dir,"browser-jobs.json",[{...job,state:"claimed"}]);browserPhase(dir,id,"prepared");browserPhase(dir,id,"sending");browserPhase(dir,id,"sent",{body:job.body,messageId:"owner",url:dotUrl});browserReceive(dir,id,{role:"Dot",direction:"received",body:`[FROM:Dot]\nrequest_id: ${id}\nAUTOSS-ASK | ${id}-1 | hub | 어떤 자료를 선택할까요?`,messageId:"dot-question",url:dotUrl});const patch=browserProjectStep(dir,run,0);assert.equal(patch.status,"attention");const current={...run,stages:[{...run.stages[0],...patch}]};assert.equal(browserProjectQuestions([current],browserJobs(dir))[0].closed,false);assert.equal(browserProjectQuestions([{...current,stages:[{...current.stages[0],browserJobId:randomUUID(),previousBrowserJobs:[id]}]}],browserJobs(dir))[0].closed,true);}finally{cleanup(dir);}
});

test("the paired extension restores a split Poke reply from the verified tab without storing other messages",async()=>{
 const {dir,id,run,token}=fixture();
 const listener=createServer();
 await new Promise<void>(resolve=>listener.listen(0,"127.0.0.1",resolve));
 const port=(listener.address() as {port:number}).port;
 await new Promise<void>(resolve=>listener.close(()=>resolve()));
 const previousPort=process.env.AGENT_HUB_LOCAL_PORT;
 process.env.AGENT_HUB_LOCAL_PORT=String(port-2);
 const profile:Record<string,unknown>={token,enabled:true};
 const sockets:WebSocket[]=[];
 startBrowserBridge(dir);
 try {
  const started=new Date(Date.now()-60_000).toISOString();
  const step=run.stages[0];
  Object.assign(step,{role:"Poke",started,pokeDelivery:"accepted",pokeReplyChannel:"telegram",pokeRequestId:id});
  writeTeamJson(dir,"projects.json",[run]);
  const old=randomUUID();
  const fixtureLines=(requestId:string)=>["[FROM:Poke]",`AH-DONE ${requestId} Poke`,
    `request_id: ${requestId}`,"VOTE: YES","VERIFIED: complete split receipt","AH-END"];
  const seconds=Math.floor(Date.now()/1000)-30;
  const rows=[...fixtureLines(old),...fixtureLines(id),fixtureLines(id).join("\n")];
  const {document}=parseHTML('<div id="column-center"><div class="chat active"><div class="chat-info">Poke bot</div>'+
    rows.map((body,index)=>'<div class="bubble '+(index===rows.length-1?"is-out":"is-in")+'" data-mid="'+
      (700+index)+'" data-timestamp="'+(seconds+index)+'"><div data-message-text-source>'+body+'</div></div>').join("")+"</div></div>");
  const wrongTab="https://web.telegram.org/k/#another_chat";
  const location={href:wrongTab};
  type MessageListener=(message:any,sender:any,respond:(value:any)=>void)=>boolean|void;
  let pageListener:MessageListener|undefined,workerListener:MessageListener|undefined;
  const pageChrome={runtime:{id:extensionId,onMessage:{addListener(fn:MessageListener){pageListener=fn;}}}};
  const extensionDir=join(process.cwd(),"..","browser-extension");
  const script=(name:string)=>readFileSync(join(extensionDir,name),"utf8");
  const pageWorld={document,location,chrome:pageChrome,TextEncoder,setTimeout};
  runInNewContext(script("dom.js"),pageWorld);
  runInNewContext(script("poke-content.js"),pageWorld);
  const bridgeChrome={
    runtime:{id:extensionId,getURL:(name:string)=>`chrome-extension://${extensionId}/${name}`,
      onMessage:{addListener(fn:MessageListener){workerListener=fn;}},
      onStartup:{addListener(){}},onInstalled:{addListener(){}}},
    storage:{local:{
      async get(keys:string|string[]){return Object.fromEntries((Array.isArray(keys)?keys:[keys]).map(key=>[key,profile[key]]));},
      async set(payload:object){Object.assign(profile,payload);},
    }},
    tabs:{
      async query(){return [{id:42,url:location.href}];},
      async create(){assert.fail("the bound Poke tab is already open");},
      async sendMessage(_tab:number,message:object){
        return new Promise(resolve=>{if(!pageListener?.(message,{id:extensionId},resolve))resolve(undefined);});
      },
    },
    alarms:{onAlarm:{addListener(){}}},
  };
  class ExtensionSocket extends WebSocket {
    constructor() {
      super(`ws://127.0.0.1:${port}/agent-hub-browser`,{origin:`chrome-extension://${extensionId}`});
      sockets.push(this);
    }
  }
  const timer=(fn:()=>void,ms:number)=>setTimeout(fn,ms).unref();
  runInNewContext(script("background.js"),{chrome:bridgeChrome,WebSocket:ExtensionSocket,
    crypto:{randomUUID},setTimeout:timer,clearTimeout});
  const bind=()=>new Promise<{ok:boolean}>(resolve=>{
    assert.equal(workerListener?.({action:"bind",role:"Poke"},
      {id:extensionId,url:bridgeChrome.runtime.getURL("popup.html")},resolve),true);
  });
  assert.equal((await bind()).ok,false);
  assert.equal(messengerState(dir,"Poke").enabled,false);
  assert.throws(()=>dom.readPokeTelegram(document,wrongTab,true),/Poke 개인/);
  location.href=pokeTelegramWeb;
  const outgoing=dom.readPokeTelegram(document,pokeTelegramWeb,true).bubbles.at(-1);
  assert.equal(outgoing.incoming,false);
  assert.equal(outgoing.body,"");
  assert.equal((await bind()).ok,true);
  const deadline=Date.now()+8000;
  do {
    if(messengerEntries(dir,"Poke").length)break;
    await new Promise(resolve=>setTimeout(resolve,50));
  } while(Date.now()<deadline);
  const replies=messengerEntries(dir,"Poke");
  assert.equal(replies.length,1);
  assert.deepEqual(browserPokePrivateState(dir),{configured:true,ready:true});
  assert.match(projectMessengerReply(step,replies)?.result??"",/complete split receipt/);
  assert.ok(!replies[0].body.includes(old));
  assert.equal(pageListener?.({scope:"agent-hub-browser",action:"send",collect:false},{id:extensionId},()=>{}),undefined);
  const peer=sockets[0],requestId=randomUUID();
  const rejected=new Promise<string>((resolve,reject)=>{
    const timeout=setTimeout(()=>reject(Error("Unsolicited observation was not answered")),2000);
    function receive(data:import("ws").RawData){
      const message=JSON.parse(data.toString());
      if(message.requestId!==requestId)return;
      peer.off("message",receive);
      clearTimeout(timeout);
      resolve(message.type);
    }
    peer.on("message",receive);
  });
  peer.send(JSON.stringify({type:"poke-observation",requestId,probeId:randomUUID(),ready:true,
    url:pokeTelegramWeb,bubbles:dom.readPokeTelegram(document,pokeTelegramWeb,true).bubbles}));
  assert.equal(await rejected,"error");
  assert.equal(messengerEntries(dir,"Poke").length,1);
  configureBrowser(dir,"pause");
  assert.deepEqual(browserPokePrivateState(dir),{configured:true,ready:false});
 } finally {
  profile.enabled=false;
  const runtime=(globalThis as any).hubBrowserBridges.get(dir);
  clearInterval(runtime.timer);
  for(const socket of sockets)socket.terminate();
  for(const client of runtime.clients)client.socket.terminate();
  await new Promise<void>(resolve=>runtime.server.close(()=>resolve()));
  (globalThis as any).hubBrowserBridges.delete(dir);
  if(previousPort===undefined)delete process.env.AGENT_HUB_LOCAL_PORT;else process.env.AGENT_HUB_LOCAL_PORT=previousPort;
  cleanup(dir);
 }
});

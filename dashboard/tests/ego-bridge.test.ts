import {test} from 'node:test';import assert from 'node:assert/strict';import {mkdtempSync,rmSync,readFileSync} from 'node:fs';import {tmpdir} from 'node:os';import {join,resolve,sep} from 'node:path';import {randomUUID} from 'node:crypto';import {runInNewContext} from 'node:vm';import {parseHTML} from 'linkedom';
import {bindEgoBrowser,queueBrowserJob,browserJobs,browserMaySend,configureBrowser,egoDraftMismatch} from '../src/lib/browser-bridge';import {advanceEgoJob,selectEgoJob} from '../src/lib/ego-bridge';import {egoScript} from '../src/lib/ego-script';import {writeTeamJson} from '../src/lib/team-feed';import {browserProjectStep} from '../src/lib/project-browser';import type {ProjectRun} from '../src/lib/project-plan';

test('a stale unconfirmed send cannot starve a current project or get sent a second time',()=>{
 const {dir,job}=fixture();
 try {
  const old={...job,id:'old',state:'sending' as const},jobs=[old,job],current=new Set([job.id]);
  assert.equal(selectEgoJob(jobs,'Dot',current,()=>true),job);
  assert.equal(selectEgoJob(jobs,'Dot',current,()=>false),old);
  assert.equal(selectEgoJob([{...old,state:'queued'}],'Dot',new Set(),()=>true),undefined);
 } finally {clean(dir);}
});
const url='https://chatgpt.com/dots/test~actual';

test('ego alternates pending sends with observations of the least recently checked current job',()=>{
 const {dir,job}=fixture();
 try{
  const first={...job,id:'first',state:'sending' as const};
  const second={...job,id:'second',state:'uncertain' as const};
  const older={...job,id:'older',state:'sending' as const};
  const jobs=[older,first,second,job],active=new Set([first.id,second.id,job.id]);
  const checked=new Map([[first.id,100]]);
  assert.equal(selectEgoJob(jobs,'Dot',active,()=>true,checked),job);
  assert.equal(selectEgoJob(jobs,'Dot',active,()=>true,checked,true),second);
  checked.set(second.id,200);
  assert.equal(selectEgoJob(jobs,'Dot',active,()=>true,checked,true),first);
  const prepared={...job,state:'prepared' as const};
  assert.equal(selectEgoJob([first,prepared],'Dot',active,()=>true,checked,true),prepared);
 }finally{clean(dir);}
});
test('a current noon scan goes next after an already-owned draft',()=>{
 const {dir,job}=fixture();
 try {
  const waiting={...job,id:'waiting',state:'sending' as const};
  const scan={...job,id:'scan',role:'Instinct' as const};
  const queued={...job,role:'Instinct' as const};
  const prepared={...job,id:'yesterday-draft',role:'Instinct' as const,state:'prepared' as const};
  const active=new Set([scan.id,queued.id,waiting.id]),priority=new Set([scan.id]);
  assert.equal(selectEgoJob([queued,waiting,scan],'Instinct',active,()=>true,new Map(),true,priority),scan);
  assert.equal(selectEgoJob([queued,waiting,scan,prepared],'Instinct',active,()=>true,new Map(),true,priority),prepared);
 } finally {clean(dir);}
});

test('ego persists a verified outgoing message returned by the send before the next poll',async()=>{
 const {dir,id,job}=fixture();
 try{
  const driver:Parameters<typeof advanceEgoJob>[2]=async(_dir,input)=>{
   if(input.action==='prepare')return{draftMatches:true};
   assert.equal(input.action,'send');
   assert.equal(browserJobs(dir)[0].state,'sending');
   return {outgoing:{body:job.body,messageId:'outgoing-from-send',url}};
  };
  await advanceEgoJob(dir,id,driver);
  await advanceEgoJob(dir,id,driver);
  assert.equal(browserJobs(dir)[0].state,'sent');
  assert.equal(browserJobs(dir)[0].outgoing?.messageId,'outgoing-from-send');
 }finally{clean(dir);}
});
test('ego expands only the correlated WhatsApp caption before proving the full outgoing text',async()=>{
 const id=randomUUID(),body=`request_id: ${id} complete original owner request`,job:any={id,role:'Instinct',body,target:'https://web.whatsapp.com/',origin:{stepId:id}};
 const {document}=parseHTML(`<div id="main"><span data-testid="conversation-info-header-chat-title">Instinct</span><div data-testid="conversation-compose-box-input" contenteditable="true" aria-label="Instinct에 메시지를 입력하세요"></div><div data-id="unrelated"><div data-pre-plain-text="[time] Owner: ">another request<button data-testid="caption-read-more-button">더 알아보기</button></div></div><div data-id="target"><div data-pre-plain-text="[time] Owner: ">request_id: ${id} …<button data-testid="caption-read-more-button">더 알아보기</button></div></div></div>`);
 const pageContext:any={document,location:{href:job.target}};const clicked:string[]=[];
 const button=document.querySelector('[data-id="target"] [data-testid="caption-read-more-button"]')!;button.addEventListener('click',()=>{clicked.push('target');button.parentElement!.textContent=body;});
 const page={url:async()=>job.target,evaluate:async(fn:any,arg:any)=>{pageContext.argument=arg;return runInNewContext(typeof fn==='string'?fn:`(${fn.toString()})(argument)`,pageContext);},waitForFunction:async(fn:any,arg:any)=>{pageContext.argument=arg;assert.ok(runInNewContext(`(${fn.toString()})(argument)`,pageContext));}};
 const output:string[]=[];await runInNewContext('(async()=>{'+egoScript({spaceId:2,action:'observe',role:'Instinct',job,bindings:{Instinct:{url:job.target,recipient:'Instinct'}}},readFileSync('../browser-extension/dom.js','utf8'))+'})()',{listTaskSpaces:async()=>[{id:2,ownership:'agent'}],taskSpace:async()=>({pages:async()=>[page]}),console:{log:(line:string)=>output.push(line)},process:{exitCode:0}});
 assert.equal(clicked.length,1);assert.equal(JSON.parse(output[0].slice(12)).outgoing.body,body);assert.ok(document.querySelector('[data-id="unrelated"] [data-testid="caption-read-more-button"]'));
});
test('ego reads a reply below an expanded request without sending or fabricating a message',async()=>{
 const id=randomUUID(),body=`Original request_id: ${id}`,target='https://web.whatsapp.com/',job:any={id,role:'Instinct',body,target,origin:{stepId:id}};
 const {document}=parseHTML(`<div id="main"><span data-testid="conversation-info-header-chat-title">Instinct</span><div data-testid="conversation-compose-box-input" contenteditable="true" aria-label="Instinct에 메시지를 입력하세요"></div><div data-id="owner"><div data-pre-plain-text="[time] Owner: ">${body}</div></div><button aria-label="맨 아래로 스크롤">latest</button></div>`);
 const context:any={document,location:{href:target}},clicks:string[]=[];
 const page={url:async()=>target,evaluate:async(fn:any,arg:any)=>{context.argument=arg;return runInNewContext(typeof fn==='string'?fn:`(${fn.toString()})(argument)`,context);},click:async(selector:string)=>{
   clicks.push(selector);assert.match(selector,/맨 아래로 스크롤/);document.querySelector('button')!.remove();
   const incoming=document.createElement('div');incoming.setAttribute('data-id','actual-reply');incoming.innerHTML=`<div data-pre-plain-text="[time] Instinct: ">[FROM:Instinct]<br>AH-DONE ${id} Instinct<br>request_id: ${id}<br>VOTE: NO<br>AH-END</div>`;document.querySelector('#main')!.append(incoming);
 },waitForFunction:async(fn:any,arg:any)=>{context.argument=arg;assert.ok(runInNewContext(`(${fn.toString()})(argument)`,context));}};
 const output:string[]=[];await runInNewContext('(async()=>{'+egoScript({spaceId:2,action:'observe',role:'Instinct',job,bindings:{Instinct:{url:target,recipient:'Instinct'}}},readFileSync('../browser-extension/dom.js','utf8'))+'})()',{listTaskSpaces:async()=>[{id:2,ownership:'agent'}],taskSpace:async()=>({pages:async()=>[page]}),console:{log:(line:string)=>output.push(line)},process:{exitCode:0}});
 const actual=JSON.parse(output[0].slice(12));assert.equal(clicks.length,1);assert.equal(actual.outgoing.body,body);assert.equal(actual.receipt.messageId,'actual-reply');assert.match(actual.receipt.body,/VOTE: NO/);
});
function fixture(){const dir=mkdtempSync(join(tmpdir(),'agenthub-ego-test-')),id=randomUUID(),run:ProjectRun={id:randomUUID(),title:'ego transport boundary',brief:'Synthetic test',context:'',project:'hub',at:new Date().toISOString(),mode:'connected',paused:false,stages:[{id,role:'Dot',work:'Test',status:'waiting',phase:'contribution'}]};writeTeamJson(dir,'projects.json',[run]);bindEgoBrowser(dir,2,{Dot:{url,recipient:'Dot'},Instinct:{url:'https://web.whatsapp.com/',recipient:'Instinct'}});const job=queueBrowserJob(dir,{id,role:'Dot',body:`Synthetic owner request\nrequest_id: ${id}`,origin:{runId:run.id,stepId:id,title:run.title}});return{dir,id,run,job};}
function clean(dir:string){const target=resolve(dir);assert.ok(target.startsWith(resolve(tmpdir())+sep)&&target.split(sep).at(-1)?.startsWith('agenthub-ego-test-'));rmSync(target,{recursive:true,force:true});}
test('ego resumes a Dot input interruption only after matching the existing unsent draft', async () => {
 const {dir,id,job} = fixture();
 try {
  writeTeamJson(dir,'browser-jobs.json',[{...job,state:'attention',detail:egoDraftMismatch}]);
  const calls:string[] = [];
  const driver: Parameters<typeof advanceEgoJob>[2] = async (_dir,input) => {
   calls.push(input.action);
   return {draftMatches:true,sendReady:true};
  };
  await advanceEgoJob(dir,id,async () => ({draftMatches:false,sendReady:true}));
  assert.equal(browserJobs(dir)[0].state,'attention');
  await advanceEgoJob(dir,id,async () => ({draftMatches:true,sendReady:true,outgoing:{body:job.body,messageId:'existing',url}}));
  assert.equal(browserJobs(dir)[0].state,'attention');
  await advanceEgoJob(dir,id,driver);
  assert.equal(browserJobs(dir)[0].state,'prepared');
  await advanceEgoJob(dir,id,driver);
  assert.equal(browserJobs(dir)[0].state,'sending');
  assert.deepEqual(calls,['observe','send']);
 } finally { clean(dir); }
});
test('ego persists sending before the click and observes an interrupted send without resending',async()=>{const {dir,id,run,job}=fixture();try{const calls:string[]=[];const driver:any=async(_dir:string,input:any)=>{calls.push(input.action);if(input.action==='prepare'){assert.equal(browserJobs(dir)[0].state,'claimed');return{draftMatches:true};}if(input.action==='send'){assert.equal(browserJobs(dir)[0].state,'sending');throw Error('Synthetic interruption after the send boundary');}return{outgoing:{body:job.body,messageId:'actual-outgoing-fixture',url},receipt:{role:'Dot',direction:'received',messageId:'actual-incoming-fixture',url,body:`[FROM:Dot]\nAH-DONE ${id} Dot\nrequest_id: ${id}\nEGO_FIXTURE_OK\nAH-END`}};};await advanceEgoJob(dir,id,driver);assert.equal(browserJobs(dir)[0].state,'prepared');await assert.rejects(advanceEgoJob(dir,id,driver),/interruption/);assert.equal(browserJobs(dir)[0].state,'uncertain');await advanceEgoJob(dir,id,driver);assert.equal(browserJobs(dir)[0].state,'reply');await advanceEgoJob(dir,id,driver);assert.deepEqual(calls,['prepare','send','observe']);assert.equal(browserProjectStep(dir,run,0).status,'done');}finally{clean(dir);}});
test('ego preserves drafts, owner pause, and an existing extension request route',async()=>{const {dir,id,job}=fixture();try{configureBrowser(dir,'pause');let calls=0;const driver:any=async()=>{calls++;throw Error('Existing owner draft');};await advanceEgoJob(dir,id,driver);assert.equal(calls,0);assert.equal(browserJobs(dir)[0].state,'queued');configureBrowser(dir,'resume');await assert.rejects(advanceEgoJob(dir,id,driver),/draft/);assert.equal(browserJobs(dir)[0].state,'attention');await advanceEgoJob(dir,id,driver);assert.equal(calls,1);writeTeamJson(dir,'browser-jobs.json',[{...job,driver:'extension'}]);assert.equal(browserMaySend(dir,{...job,driver:'extension'}),false);await advanceEgoJob(dir,id,driver);assert.equal(calls,1);}finally{clean(dir);}});
test('ego does not claim a workspace handed to the user',async()=>{const output:string[]=[];const process={exitCode:0};await runInNewContext('(async()=>{'+egoScript({spaceId:2,action:'check',allowClaim:true,bindings:{}},'')+'})()',{listTaskSpaces:async()=>[{id:2,ownership:'agentDelegatedToUser'}],claimTaskSpace:()=>{throw Error('Must not claim user control');},console:{log:(line:string)=>output.push(line)},process});assert.equal(process.exitCode,1);assert.match(output[0],/사용자가 ego/);});
test('ego treats request content as serialized data rather than executable source',async()=>{const {dir,job}=fixture();try{const malicious={...job,body:'"; globalThis.injected = true; //\n한글 요청'};const output:string[]=[];const page={url:async()=>url,evaluate:async(_code:unknown,arg:any)=>typeof _code==='string'?undefined:{ready:true,draft:'',outgoing:{body:arg.job.body,messageId:'fixture',url}}};const context:any={listTaskSpaces:async()=>[{id:2,ownership:'agent'}],taskSpace:async()=>({pages:async()=>[page]}),console:{log:(line:string)=>output.push(line)},process:{exitCode:0}};await runInNewContext('(async()=>{'+egoScript({spaceId:2,action:'observe',role:'Dot',job:malicious,bindings:{Dot:{url,recipient:'Dot'}}},'')+'})()',context);assert.equal(context.injected,undefined);assert.equal(JSON.parse(output[0].slice(12)).outgoing.body,malicious.body);}finally{clean(dir);}});

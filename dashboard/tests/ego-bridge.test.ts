import {test} from 'node:test';import assert from 'node:assert/strict';import {mkdtempSync,rmSync,readFileSync,writeFileSync} from 'node:fs';import {tmpdir} from 'node:os';import {join,resolve,sep} from 'node:path';import {randomUUID} from 'node:crypto';import {runInNewContext} from 'node:vm';import {parseHTML} from 'linkedom';
import {bindEgoBrowser,queueBrowserJob,browserJobs,browserMaySend,configureBrowser,egoDraftMismatch,browserConfig,browserPhase} from '../src/lib/browser-bridge';import {advanceEgoJob,selectEgoJob,EgoInvocationHeld,connectEgo,egoState,checkEgoConnections} from '../src/lib/ego-bridge';import {egoScript} from '../src/lib/ego-script';import {writeTeamJson} from '../src/lib/team-feed';import {browserProjectStep} from '../src/lib/project-browser';import type {ProjectRun} from '../src/lib/project-plan';
import {saveTeamSelection} from '../src/lib/team-setup';
import {waitingPokeReceiptSteps} from '../src/lib/project-messenger';
import {browserReceive,egoExistingDraft,egoDraftCleared,egoSendPreflight,canRecheckEgoDotDraft} from '../src/lib/browser-bridge';
import {openMeeting,recoverContestRound,transportTimeout} from '../src/lib/kirio';
import {reconcileHeldContestReceipts} from '../src/lib/project-engine';
import {pathToFileURL} from 'node:url';
import {pokeTelegramWeb} from '../src/lib/messenger-replies';

test('Poke polling excludes old council rounds but keeps looking for a live transport hold', () => {
 const {dir,run}=fixture();
 try {
  const now=Date.now(),started=new Date(now-3000).toISOString();
  run.stages=[];
  run.contest={kind:'entry',key:'poke-receipts',deadline:new Date(now+60000).toISOString()};
  run.council={track:'contest',state:'active',rounds:[],continuous:false,allowCode:false};
  openMeeting(run,'roleVote','old request',1);
  Object.assign(run.stages.findLast(step=>step.role==='Poke')!,{status:'waiting',started});
  assert.equal(waitingPokeReceiptSteps(run,now).length,1);
  openMeeting(run,'roleVote','new request',2);
  assert.equal(waitingPokeReceiptSteps(run,now).length,0);
  Object.assign(run.stages.findLast(step=>step.role==='Poke')!,{status:'waiting',started});
  run.council.state='hold';
  run.council.reason=transportTimeout;
  assert.equal(waitingPokeReceiptSteps(run,now).length,1);
  assert.equal(waitingPokeReceiptSteps(run,now+60000).length,0);
  run.council.rounds.at(-1)!.closed=started;
  assert.equal(waitingPokeReceiptSteps(run,now).length,0);
 } finally {clean(dir);}
});

test('ego Poke readiness only reads the designated chat, and reopens it for active work only', async () => {
 const domSource=readFileSync('../browser-extension/dom.js','utf8');
 async function readiness(open:boolean,existingOnly:boolean,href=pokeTelegramWeb) {
  const chat={
   querySelector:(selector:string)=>{assert.equal(selector,'.chat-info');return {textContent:'Poke'};},
   querySelectorAll:()=>assert.fail('readiness must not collect messages'),
  };
  const context={
   location:{href},
   document:{querySelector:(selector:string)=>{assert.equal(selector,'#column-center .chat.active');return chat;}},
  };
  const page={
   url:async()=>pokeTelegramWeb,
   evaluate:async(fn:string|(()=>unknown))=>runInNewContext(typeof fn==='string'?fn:`(${fn.toString()})()`,context),
   goto:async(url:string)=>assert.equal(url,pokeTelegramWeb),
  };
  let opened=0;
  const output:string[]=[];
  await runInNewContext('(async()=>{'+egoScript({spaceId:2,action:'poke-ready',bindings:{},existingOnly},domSource)+'})()',{
   listTaskSpaces:async()=>[{id:2,ownership:'agent'}],
   taskSpace:async()=>({
    pages:async()=>assert.fail('must not inspect unrelated renderer URLs'),
    tabs:async()=>[{label:'hung-dot',url:'https://chatgpt.com/dots/stalled'},...(open?[{label:'poke',url:pokeTelegramWeb}]:[])],
    page:(label:string)=>{assert.equal(label,'poke');return page;},
    newPage:async()=>{assert.equal(existingOnly,false);opened++;return page;},
   }),
   console:{log:(line:string)=>output.push(line)},
   process:{exitCode:0},
  });
  return {opened,result:JSON.parse(output[0].slice(12))};
 }
 const available={ready:true,pokeUrl:pokeTelegramWeb};
 assert.deepEqual(await readiness(true,true),{opened:0,result:available});
 const missing=await readiness(false,true);
 assert.equal(missing.opened,0);
 assert.match(missing.result.error,/Poke 개인 대화/);
 assert.deepEqual(await readiness(false,false),{opened:1,result:available});
 const wrongChat=await readiness(true,true,'https://web.telegram.org/k/#another');
 assert.match(wrongChat.result.error,/Poke 개인 Telegram/);
});

test('the ego filesystem return carries an entire long response past the CLI output limit', async () => {
 const dir=mkdtempSync(join(tmpdir(),'agenthub-ego-test-return-'));
 try {
  const file=join(dir,'read.mjs'), result=join(dir,'result.json'), body='긴 실제 회신'.repeat(20000);
  const fixture='const listTaskSpaces=async()=>[{id:2,name:"test",ownership:"agent"}];\n' +
    'const page={url:async()=>"https://chatgpt.com/dots/test~actual",evaluate:async()=>({visibleMessages:[' +
    JSON.stringify(body) + ']})};\nconst taskSpace=async()=>({tabs:async()=>[{label:"bound",url:await page.url()}],page:()=>page});\n';
  const code=egoScript({spaceId:2,action:'check',bindings:{Dot:{url,recipient:'Dot'}}},'',result);
  writeFileSync(file,fixture + code);
  await import(pathToFileURL(file).href);
  const stored=JSON.parse(readFileSync(result,'utf8'));
  assert.equal(stored.observations[0].rows[0],body);
 } finally { clean(dir); }
});

test('screen gestures only reach the existing, matching browser surface',async()=>{
 const address='https://chatgpt.com/dots/test~actual';
 async function pointer(label:string,width:number,kind:'tap'|'scroll'){
  const events:Array<[string,number,number]>=[],output:string[]=[];
  const page={
   label,
   url:async()=>address,
   evaluate:async()=>({x:0,y:0,width,height:600,stamp:'snapshot'}),
   mouse:{
    click:async(x:number,y:number)=>{events.push(['click',x,y]);},
   },
   cdp:async(method:string,{type,x,y,deltaX,deltaY}:{type:string;x:number;y:number;deltaX:number;deltaY:number})=>{
    assert.equal(method,'Input.dispatchMouseEvent');
    assert.equal(type,'mouseWheel');
    assert.equal(deltaX,0);
    assert.equal(deltaY,360);
    events.push(['wheel',x,y]);
   },
  };
  const source=egoScript({spaceId:2,action:'pointer',role:'Dot',bindings:{Dot:{url:address,recipient:'Dot'}},
    surface:{url:address,page:'actual',x:0,y:0,width:800,height:600,stamp:'snapshot'},
    pointer:{kind,x:0.5,y:0.25,delta:360}},'');
  await runInNewContext('(async()=>{'+source+'})()',{
   listTaskSpaces:async()=>[{id:2,ownership:'agent'}],
   taskSpace:async()=>({tabs:async()=>[{label,url:address}],page:()=>page,newPage:async()=>assert.fail('must not open a tab')}),
   console:{log:(line:string)=>output.push(line)},process:{exitCode:0},
  });
  return {events,result:JSON.parse(output[0].slice(12))};
 }
 assert.deepEqual(await pointer('actual',800,'tap'),{events:[['click',400,150]],result:{ready:true}});
 assert.deepEqual(await pointer('actual',800,'scroll'),{events:[['wheel',400,150]],result:{ready:true}});
 for(const [label,width] of [['old',800],['actual',900]] as const){
  const changed=await pointer(label,width,'tap');
  assert.deepEqual(changed.events,[]);
  assert.match(changed.result.error,/바뀌었습니다/);
 }
});

test('a stale unconfirmed send cannot starve a current project or get sent a second time',()=>{
 const {dir,job}=fixture();
 try {
  const old={...job,id:'old',state:'sending' as const},jobs=[old,job],current=new Set([job.id]);
  assert.equal(selectEgoJob(jobs,'Dot',current,()=>true),job);
  assert.equal(selectEgoJob(jobs,'Dot',current,()=>false),old);
  assert.equal(selectEgoJob(jobs,'Dot',current,()=>true,new Map(),false,new Set(),true),old);
  assert.equal(selectEgoJob(jobs,'Dot',current,()=>true,new Map(),false,new Set([job.id]),true),job);
  assert.equal(selectEgoJob([{...old,state:'queued'}],'Dot',new Set(),()=>true),undefined);
 } finally {clean(dir);}
});
const url='https://chatgpt.com/dots/test~actual';

test('a live direct peer request precedes queued background work but not a prepared composer',()=>{
 const {dir,job}=fixture();try{
  const direct={...job,id:'direct-peer',origin:{...job.origin,runId:'bus:active-test'}};
  const prepared={...job,id:'prepared',state:'prepared' as const};
  const ids=new Set([job.id,direct.id]),priority=new Set([job.id]);
  assert.equal(selectEgoJob([job,direct],'Dot',ids,()=>true,new Map(),true,priority,true),direct);
  assert.equal(selectEgoJob([prepared,job,direct],'Dot',ids,()=>true,new Map(),true,priority,true),prepared);
  assert.equal(selectEgoJob([job,direct],'Dot',ids,j=>j.id!==direct.id,new Map(),true,priority,true),job);
 }finally{clean(dir);}
});

test('a manual hold before SDK invocation retains prepared state; a real send still occurs once after release',async()=>{
 const {dir,id,job}=fixture();try{
  await advanceEgoJob(dir,id,async()=>({draftMatches:true}));
  await advanceEgoJob(dir,id,async()=>{throw new EgoInvocationHeld();});
  assert.equal(browserJobs(dir)[0].state,'prepared');
  assert.equal(browserJobs(dir)[0].outgoing,undefined);
  let sends=0;
  await advanceEgoJob(dir,id,async(_dir,input)=>{
   assert.equal(input.action,'send');sends++;
   return {outgoing:{body:job.body,messageId:'actual-once',url}};
  });
  assert.equal(sends,1);assert.equal(browserJobs(dir)[0].state,'sent');
  await advanceEgoJob(dir,id,async(_dir,input)=>{assert.equal(input.action,'observe');return {};});
  assert.equal(sends,1);
 }finally{clean(dir);}
});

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
 const output:string[]=[];await runInNewContext('(async()=>{'+egoScript({spaceId:2,action:'observe',role:'Instinct',job,bindings:{Instinct:{url:job.target,recipient:'Instinct'}}},readFileSync('../browser-extension/dom.js','utf8'))+'})()',{listTaskSpaces:async()=>[{id:2,ownership:'agent'}],taskSpace:async()=>pageTask(page),console:{log:(line:string)=>output.push(line)},process:{exitCode:0}});
 assert.equal(clicked.length,1);assert.equal(JSON.parse(output[0].slice(12)).outgoing.body,body);assert.ok(document.querySelector('[data-id="unrelated"] [data-testid="caption-read-more-button"]'));
});
test('ego checks the latest Instinct messages when an in-flight request is below the viewport',async()=>{
 const id=randomUUID(),body=`Original request_id: ${id}`,target='https://web.whatsapp.com/',job:any={id,role:'Instinct',state:'sending',body,target,origin:{stepId:id}};
 const {document}=parseHTML(`<div id="main"><span data-testid="conversation-info-header-chat-title">Instinct</span><div data-testid="conversation-compose-box-input" contenteditable="true" aria-label="Instinct에 메시지를 입력하세요"></div><button aria-label="맨 아래로 스크롤">latest</button></div>`);
 const context:any={document,location:{href:target}},clicks:string[]=[];
 const page={url:async()=>target,evaluate:async(fn:any,arg:any)=>{context.argument=arg;return runInNewContext(typeof fn==='string'?fn:`(${fn.toString()})(argument)`,context);},click:async(selector:string)=>{
   clicks.push(selector);assert.match(selector,/맨 아래로 스크롤/);document.querySelector('button')!.remove();
   const outgoing=document.createElement('div');outgoing.setAttribute('data-id','owner');outgoing.innerHTML=`<div data-pre-plain-text="[time] Owner: ">${body}</div>`;document.querySelector('#main')!.append(outgoing);
   const incoming=document.createElement('div');incoming.setAttribute('data-id','actual-reply');incoming.innerHTML=`<div data-pre-plain-text="[time] Instinct: ">[FROM:Instinct]<br>AH-DONE ${id} Instinct<br>request_id: ${id}<br>VOTE: NO<br>AH-END</div>`;document.querySelector('#main')!.append(incoming);
 },waitForFunction:async(fn:any,arg:any)=>{context.argument=arg;assert.ok(runInNewContext(`(${fn.toString()})(argument)`,context));}};
 const output:string[]=[];await runInNewContext('(async()=>{'+egoScript({spaceId:2,action:'observe',role:'Instinct',job,bindings:{Instinct:{url:target,recipient:'Instinct'}}},readFileSync('../browser-extension/dom.js','utf8'))+'})()',{listTaskSpaces:async()=>[{id:2,ownership:'agent'}],taskSpace:async()=>pageTask(page),console:{log:(line:string)=>output.push(line)},process:{exitCode:0}});
 const actual=JSON.parse(output[0].slice(12));assert.equal(clicks.length,1);assert.equal(actual.outgoing.body,body);assert.equal(actual.receipt.messageId,'actual-reply');assert.match(actual.receipt.body,/VOTE: NO/);
});
test('ego returns to the saved Instinct chat without disturbing a draft or clicking Send', async () => {
 const root='https://web.whatsapp.com/', contact=root+'send?phone=15550101234';
 const dom=readFileSync('../browser-extension/dom.js','utf8');
 const conversation=(draft:string)=>`<div id="pane-side"></div><div id="main"><span data-testid="conversation-info-header-chat-title">Other chat</span><div data-testid="conversation-compose-box-input" contenteditable="true">${draft}</div></div>`;
 for (const fixture of [
     {html:conversation(''),draft:'',destination:contact,expected:true},
     {html:conversation('My draft'),draft:'My draft',destination:contact,expected:false},
     {html:conversation(''),draft:'',destination:contact+'&text=unapproved',expected:false},
     {html:'<div id="app">WhatsApp loading</div>',draft:undefined,destination:contact,expected:true},
     {html:'<div id="app">Loading QR code to link your device</div>',draft:undefined,destination:contact,expected:false},
   ]) {
   const {document}=parseHTML(`<html><head><title>WhatsApp</title></head><body>${fixture.html}</body></html>`);
   Object.defineProperty(document,'readyState',{value:'complete'});
   const context={document,location:{href:root},argument:undefined as unknown};
   const navigations:string[]=[];
   const calls:string[]=[];
   const evaluate=async(fn:Function|string,arg:unknown)=>{
     context.argument=arg;
     return runInNewContext(typeof fn==='string'?fn:`(${fn.toString()})(argument)`,context);
   };
   const page={url:async()=>context.location.href,evaluate,
     goto:async(destination:string)=>{
       navigations.push(destination);
       context.location.href=destination;
       if(!document.querySelector('#main'))document.body.innerHTML=conversation(fixture.draft??'');
       document.querySelector('#main span')!.textContent='Instinct';
       document.querySelector('[contenteditable]')!.setAttribute('aria-label','Instinct에 메시지를 입력하세요');
     },
     waitForFunction:async(fn:Function)=>assert.ok(await evaluate(fn,undefined)),
     click:async()=>{calls.push('click');},
     fill:async()=>{calls.push('fill');},
   };
   const output:string[]=[];
   const code=egoScript({spaceId:2,action:'check',bindings:{Instinct:{url:root,recipient:'Instinct'}},
     restoreInstinct:true,instinctContact:fixture.destination},dom);
   await runInNewContext('(async()=>{'+code+'})()',{listTaskSpaces:async()=>[{id:2,ownership:'agent'}],
     taskSpace:async()=>pageTask(page),console:{log:(line:string)=>output.push(line)},process:{exitCode:0}});
   const state=JSON.parse(output[0].slice(12)).roles.Instinct;
   assert.equal(state.ready,fixture.expected);
   assert.deepEqual(navigations,fixture.expected?[contact]:[]);
   assert.deepEqual(calls,[]);
   assert.equal(document.querySelector('[contenteditable]')?.textContent,fixture.expected?'':fixture.draft);
 }
});
test('ego dismisses the WhatsApp notification prompt only for the same Instinct draft', async () => {
 const id=randomUUID(),body=`request_id: ${id} original draft`,target='https://web.whatsapp.com/';
 const job={id,role:'Instinct' as const,body,target,origin:{runId:id,stepId:id,title:'Test'},at:'now',state:'sending' as const};
 const dom=readFileSync('../browser-extension/dom.js','utf8');
 for (const scenario of [
   {title:'What App 알림 받기',newDraft:body,expected:['later','send']},
   {title:'What App 알림 받기',newDraft:'An edited draft',expected:['later']},
   {title:'Other confirmation',newDraft:body,expected:[]},
 ]) {
   const {document}=parseHTML(`<html><body><div id="main"><span data-testid="conversation-info-header-chat-title">Instinct</span><div data-testid="conversation-compose-box-input" contenteditable="true" aria-label="Instinct에 메시지를 입력하세요">${body}</div><button aria-label="보내기">Send</button></div><div role="dialog"><h2>${scenario.title}</h2><button>나중에 하기</button></div></body></html>`);
   for(const node of document.querySelectorAll('[role="dialog"],button'))Object.defineProperty(node,'getBoundingClientRect',{value:()=>({height:30})});
   const pageContext={document,location:{href:target},argument:undefined as unknown};
   const evaluate=async(fn:Function|string,arg?:unknown)=>{pageContext.argument=arg;return runInNewContext(typeof fn==='string'?fn:`(${fn.toString()})(argument)`,pageContext);};
   const clicks:string[]=[];
   const page={url:async()=>target,evaluate,waitForFunction:async(fn:Function)=>assert.ok(await evaluate(fn)),click:async(selector:string)=>{
     const editor=document.querySelector('[contenteditable]')!;
     if(selector.includes('나중에 하기')){
       clicks.push('later');document.querySelector('[role="dialog"]')!.remove();editor.textContent=scenario.newDraft;
     }else{
       assert.match(selector,/#main button/);clicks.push('send');editor.textContent='';
       const message=document.createElement('div');message.setAttribute('data-id','outgoing');
       message.innerHTML=`<span data-pre-plain-text="[00:00] Owner: ">${body}</span>`;document.querySelector('#main')!.append(message);
     }
   }};
   const output:string[]=[];
   const input={spaceId:2,action:'send' as const,role:'Instinct' as const,job,bindings:{Instinct:{url:target,recipient:'Instinct'}}};
   await runInNewContext('(async()=>{'+egoScript(input,dom)+'})()',{listTaskSpaces:async()=>[{id:2,ownership:'agent'}],taskSpace:async()=>pageTask(page),console:{log:(line:string)=>output.push(line)},process:{exitCode:0}});
   assert.deepEqual(clicks,scenario.expected);
   const result=JSON.parse(output[0].slice(12));
   if(scenario.expected.includes('send'))assert.equal(result.outgoing.body,body);
   else assert.match(result.error,/확인/);
 }
});
function fixture(){const dir=mkdtempSync(join(tmpdir(),'agenthub-ego-test-')),id=randomUUID(),run:ProjectRun={id:randomUUID(),title:'ego transport boundary',brief:'Synthetic test',context:'',project:'hub',at:new Date().toISOString(),mode:'connected',paused:false,stages:[{id,role:'Dot',work:'Test',status:'waiting',phase:'contribution'}]};writeTeamJson(dir,'projects.json',[run]);bindEgoBrowser(dir,2,{Dot:{url,recipient:'Dot'},Instinct:{url:'https://web.whatsapp.com/',recipient:'Instinct'}});const job=queueBrowserJob(dir,{id,role:'Dot',body:`Synthetic owner request\nrequest_id: ${id}`,origin:{runId:run.id,stepId:id,title:run.title}});return{dir,id,run,job};}
function clean(dir:string){const target=resolve(dir);assert.ok(target.startsWith(resolve(tmpdir())+sep)&&target.split(sep).at(-1)?.startsWith('agenthub-ego-test-'));rmSync(target,{recursive:true,force:true});}
test('ego binds a complete Dot receipt to the original send when the outgoing row is absent', async () => {
 const {dir,id,run,job}=fixture();
 try {
  writeTeamJson(dir,'browser-jobs.json',[{...job,state:'sending'}]);
  const receipt={role:'Dot',direction:'received',messageId:'service-completion',url,
   body:`[FROM:Dot]\nAH-DONE ${id} Dot\nrequest_id: ${id}\nARTIFACT: 실제 확인 자료\nAH-END`};
  assert.throws(()=>browserReceive(dir,id,receipt),/발신 원문/);
  await advanceEgoJob(dir,id,async()=>({receipt:{...receipt,body:receipt.body.replace('ARTIFACT: 실제 확인 자료\n','')}}));
  assert.equal(browserJobs(dir)[0].state,'sending');
  await advanceEgoJob(dir,id,async()=>({receipt:{...receipt,body:receipt.body.replace('request_id: '+id,'request_id: '+randomUUID())}}));
  assert.equal(browserJobs(dir)[0].state,'sending');
  const actions:string[]=[];
  await advanceEgoJob(dir,id,async(_dir,input)=>{actions.push(input.action);return {receipt};});
  const stored=browserJobs(dir)[0];
  assert.deepEqual(actions,['observe']);
  assert.equal(stored.state,'reply');
  assert.equal(stored.outgoing,undefined);
  assert.equal(stored.reply?.messageId,receipt.messageId);
  assert.match(browserProjectStep(dir,run,0).result!,/실제 확인 자료/);
 } finally {clean(dir);}
});
test('a pre-send Dot draft conflict can resume a transport hold after the editor is empty', async () => {
 const {dir,run}=fixture();
 try {
  const now=Date.now();
  run.stages=[];
  run.contest={kind:'entry',key:'draft-conflict',deadline:new Date(now+86400_000).toISOString()};
  run.council={track:'contest',state:'active',rounds:[],continuous:false,allowCode:false,production:true};
  openMeeting(run,'work','',1,undefined,now-3600_000);
  const dot=run.stages.find(step=>step.role==='Dot')!;
  const id=dot.id;
  Object.assign(dot,{browserJobId:id,started:new Date(now-1800_000).toISOString(),status:'attention',detail:egoExistingDraft});
  const job=queueBrowserJob(dir,{id,role:'Dot',body:`request_id: ${id}`,origin:{runId:run.id,stepId:id,title:run.title}});
  writeTeamJson(dir,'browser-jobs.json',[{...job,state:'attention',detail:egoExistingDraft}]);
  run.council.state='hold';
  run.council.reason=transportTimeout;
  writeTeamJson(dir,'projects.json',[run]);
  assert.equal(recoverContestRound(run,now),false);
  await advanceEgoJob(dir,id,async()=>({draft:'owner draft',sendReady:true}));
  assert.equal(browserJobs(dir)[0].state,'attention');
  await advanceEgoJob(dir,id,async(_dir,input)=>{assert.equal(input.action,'observe');return {draft:'',sendReady:false};});
  const queued=browserJobs(dir)[0];
  assert.equal(queued.state,'queued');
  assert.equal(queued.detail,egoDraftCleared);
  assert.equal(browserMaySend(dir,queued),false);
  assert.equal(reconcileHeldContestReceipts(dir,[run],now).draftCleared,true);
  assert.equal(recoverContestRound(run,now),true);
  writeTeamJson(dir,'projects.json',[run]);
  assert.equal(browserMaySend(dir,queued),true);
  assert.equal(browserJobs(dir)[0].id,id);
 } finally {clean(dir);}
});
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

test('a Dot pre-click failure rechecks the same unsent draft after the provider recovers', async () => {
 const {dir,id,job}=fixture();
 try {
  writeTeamJson(dir,'browser-jobs.json',[{...job,state:'uncertain',detail:egoSendPreflight}]);
  const calls:string[]=[];
  await advanceEgoJob(dir,id,async(_dir,input)=>{calls.push(input.action);return {draftMatches:true,sendReady:false};});
  assert.equal(browserJobs(dir)[0].state,'uncertain');
  await advanceEgoJob(dir,id,async(_dir,input)=>{calls.push(input.action);return {draftMatches:false,sendReady:true};});
  assert.equal(browserJobs(dir)[0].state,'uncertain');
  await advanceEgoJob(dir,id,async(_dir,input)=>{calls.push(input.action);return {draftMatches:true,sendReady:true};});
  assert.equal(browserJobs(dir)[0].state,'prepared');
  await advanceEgoJob(dir,id,async(_dir,input)=>{calls.push(input.action);return {};});
  assert.equal(browserJobs(dir)[0].state,'sending');
  assert.equal(browserJobs(dir)[0].id,id);
  assert.deepEqual(calls,['observe','observe','observe','send']);
 } finally {clean(dir);}
});

test('a later observation error retains proof that the previous send stopped before clicking',async()=>{
 const {dir,id}=fixture();
 try{
  await advanceEgoJob(dir,id,async()=>({draftMatches:true}));
  await assert.rejects(advanceEgoJob(dir,id,async()=>{throw Error(egoSendPreflight);}),/전송 직전/);
  assert.equal(browserJobs(dir)[0].preflightStopped,true);
  browserPhase(dir,id,'uncertain',undefined,'Provider connection unavailable during observation');
  assert.equal(canRecheckEgoDotDraft(browserJobs(dir)[0]),true);
  await advanceEgoJob(dir,id,async()=>({draftMatches:true,sendReady:true}));
  assert.equal(browserJobs(dir)[0].state,'prepared');
  await assert.rejects(advanceEgoJob(dir,id,async()=>{throw Error('Ambiguous send outcome');}),/Ambiguous/);
  assert.equal(browserJobs(dir)[0].preflightStopped,undefined);
  assert.equal(canRecheckEgoDotDraft(browserJobs(dir)[0]),false);
 }finally{clean(dir);}
});

test('connecting only Instinct does not require a Dot URL or login',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'agenthub-ego-test-instinct-only-'));
 const old=process.env.AGENT_HUB_OFFLINE_PREVIEW;process.env.AGENT_HUB_OFFLINE_PREVIEW='1';
 try{
  saveTeamSelection(dir,['Instinct']);
  await connectEgo(dir,2,async(_dir,input)=>{
   assert.deepEqual(Object.keys(input.bindings),['Instinct']);
   return {roles:{Instinct:{ready:true,detail:'Fixture logged-in contact'}},spaceName:'Selected service'};
  });
  assert.equal(browserConfig(dir).bindings.Dot,undefined);
  assert.equal(browserConfig(dir).bindings.Instinct?.recipient,'Instinct');
  assert.equal(egoState(dir).roles.Instinct?.ready,true);
 }finally{if(old===undefined)delete process.env.AGENT_HUB_OFFLINE_PREVIEW;else process.env.AGENT_HUB_OFFLINE_PREVIEW=old;clean(dir);}
});

test('a selected Dot check preserves the existing unselected contact and its matching observation',async()=>{
 const {dir}=fixture(),old=process.env.AGENT_HUB_OFFLINE_PREVIEW;process.env.AGENT_HUB_OFFLINE_PREVIEW='1';
 try{
  saveTeamSelection(dir,['Dot']);
  writeTeamJson(dir,'ego-browser-state.json',{roles:{Instinct:{ready:true,detail:'Earlier contact check',url:'https://web.whatsapp.com/',checkedAt:'2026-01-01T00:00:00Z'}}});
  await connectEgo(dir,2,async(_dir,input)=>{
   assert.deepEqual(Object.keys(input.bindings),['Dot']);
   return {roles:{Dot:{ready:true,detail:'Fixture logged-in Dot'}}};
  });
  assert.equal(browserConfig(dir).bindings.Instinct?.url,'https://web.whatsapp.com/');
  assert.equal(egoState(dir).roles.Instinct?.checkedAt,'2026-01-01T00:00:00Z');
  assert.equal(egoState(dir).roles.Dot?.ready,true);
 }finally{if(old===undefined)delete process.env.AGENT_HUB_OFFLINE_PREVIEW;else process.env.AGENT_HUB_OFFLINE_PREVIEW=old;clean(dir);}
});

test('a failed selected-service check leaves the previous browser configuration intact',async()=>{
 const {dir}=fixture();
 try{
  saveTeamSelection(dir,['Dot']);
  configureBrowser(dir,'pause');const before=browserConfig(dir);
  await assert.rejects(connectEgo(dir,9,async()=>({roles:{Dot:{ready:false,detail:'Log in required'}}})),/Log in required/);
  assert.deepEqual(browserConfig(dir),before);
 }finally{clean(dir);}
});

test('an ambiguous Dot click, existing delivery proof or different service never enters pre-click recovery',()=>{
 const {dir,job}=fixture();
 try {
  const stopped={...job,state:'uncertain' as const,detail:egoSendPreflight};
  assert.equal(canRecheckEgoDotDraft(stopped),true);
  assert.equal(canRecheckEgoDotDraft({...stopped,detail:'Synthetic interruption after the send boundary'}),false);
  assert.equal(canRecheckEgoDotDraft({...stopped,outgoing:{body:job.body,messageId:'sent',url,at:'now'}}),false);
  assert.equal(canRecheckEgoDotDraft({...stopped,role:'Instinct'}),false);
  assert.equal(canRecheckEgoDotDraft({...stopped,driver:'extension'}),false);
 } finally {clean(dir);}
});
test('ego persists sending before the click and observes an interrupted send without resending',async()=>{const {dir,id,run,job}=fixture();try{const calls:string[]=[];const driver:any=async(_dir:string,input:any)=>{calls.push(input.action);if(input.action==='prepare'){assert.equal(browserJobs(dir)[0].state,'claimed');return{draftMatches:true};}if(input.action==='send'){assert.equal(browserJobs(dir)[0].state,'sending');throw Error('Synthetic interruption after the send boundary');}return{outgoing:{body:job.body,messageId:'actual-outgoing-fixture',url},receipt:{role:'Dot',direction:'received',messageId:'actual-incoming-fixture',url,body:`[FROM:Dot]\nAH-DONE ${id} Dot\nrequest_id: ${id}\nEGO_FIXTURE_OK\nAH-END`}};};await advanceEgoJob(dir,id,driver);assert.equal(browserJobs(dir)[0].state,'prepared');await assert.rejects(advanceEgoJob(dir,id,driver),/interruption/);assert.equal(browserJobs(dir)[0].state,'uncertain');await advanceEgoJob(dir,id,driver);assert.equal(browserJobs(dir)[0].state,'reply');await advanceEgoJob(dir,id,driver);assert.deepEqual(calls,['prepare','send','observe']);assert.equal(browserProjectStep(dir,run,0).status,'done');}finally{clean(dir);}});
test('ego preserves drafts, owner pause, and an existing extension request route',async()=>{const {dir,id,job}=fixture();try{configureBrowser(dir,'pause');let calls=0;const driver:any=async()=>{calls++;throw Error('Existing owner draft');};await advanceEgoJob(dir,id,driver);assert.equal(calls,0);assert.equal(browserJobs(dir)[0].state,'queued');configureBrowser(dir,'resume');await assert.rejects(advanceEgoJob(dir,id,driver),/draft/);assert.equal(browserJobs(dir)[0].state,'attention');await advanceEgoJob(dir,id,driver);assert.equal(calls,1);writeTeamJson(dir,'browser-jobs.json',[{...job,driver:'extension'}]);assert.equal(browserMaySend(dir,{...job,driver:'extension'}),false);await advanceEgoJob(dir,id,driver);assert.equal(calls,1);}finally{clean(dir);}});
test('ego does not claim a workspace handed to the user',async()=>{const output:string[]=[];const process={exitCode:0};await runInNewContext('(async()=>{'+egoScript({spaceId:2,action:'check',allowClaim:true,bindings:{}},'')+'})()',{listTaskSpaces:async()=>[{id:2,ownership:'agentDelegatedToUser'}],claimTaskSpace:()=>{throw Error('Must not claim user control');},console:{log:(line:string)=>output.push(line)},process});assert.equal(process.exitCode,1);assert.match(output[0],/사용자가 ego/);});
test('ego treats request content as serialized data rather than executable source',async()=>{const {dir,job}=fixture();try{const malicious={...job,body:'"; globalThis.injected = true; //\n한글 요청'};const output:string[]=[];const page={url:async()=>url,evaluate:async(_code:unknown,arg:any)=>typeof _code==='string'?undefined:{ready:true,draft:'',outgoing:{body:arg.job.body,messageId:'fixture',url}}};const context:any={listTaskSpaces:async()=>[{id:2,ownership:'agent'}],taskSpace:async()=>pageTask(page),console:{log:(line:string)=>output.push(line)},process:{exitCode:0}};await runInNewContext('(async()=>{'+egoScript({spaceId:2,action:'observe',role:'Dot',job:malicious,bindings:{Dot:{url,recipient:'Dot'}}},'')+'})()',context);assert.equal(context.injected,undefined);assert.equal(JSON.parse(output[0].slice(12)).outgoing.body,malicious.body);}finally{clean(dir);}});

function pageTask(page:{url:()=>Promise<string>}){return {tabs:async()=>[{label:'bound',url:await page.url()}],page:()=>page};}

test('a hung unrelated renderer cannot block a different bound agent',async()=>{
 const target='https://chatgpt.com/dots/test~actual',output:string[]=[];
 const page={evaluate:async(fn:unknown)=>typeof fn==='string'?undefined:{ready:true,url:target,draft:'',visibleMessages:[]}};
 const context={listTaskSpaces:async()=>[{id:2,ownership:'agent'}],taskSpace:async()=>({
  pages:async()=>{throw Error('Must not inspect unrelated renderer URLs');},
  tabs:async()=>[{label:'hung',url:'https://web.whatsapp.com/'},{label:'dot',url:target}],
  page:(label:string)=>{assert.equal(label,'dot');return page;},
 }),console:{log:(line:string)=>output.push(line)},process:{exitCode:0}};
 await runInNewContext('(async()=>{'+egoScript({spaceId:2,action:'check',bindings:{Dot:{url:target,recipient:'Dot'}}},'')+'})()',context);
 assert.equal(JSON.parse(output[0].slice(12)).roles.Dot.ready,true);
});

test('duplicate bound tabs are rejected before selecting or adopting a page',async()=>{
 const target='https://web.whatsapp.com/',output:string[]=[];
 await runInNewContext('(async()=>{'+egoScript({spaceId:2,action:'check',bindings:{Instinct:{url:target,recipient:'Instinct'}}},'')+'})()',{
  listTaskSpaces:async()=>[{id:2,ownership:'agent'}],taskSpace:async()=>({
   tabs:async()=>[{label:'first',url:target},{label:'second',url:target}],
   page:()=>assert.fail('Ambiguous tab must not be selected'),adopt:()=>assert.fail('Must not adopt'),
  }),console:{log:(line:string)=>output.push(line)},process:{exitCode:0},
 });
 assert.equal(JSON.parse(output[0].slice(12)).roles.Instinct.ready,false);
});


test('one timed-out connection does not discard another agent health result',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'agenthub-ego-test-isolation-'));
 try{
  const calls:string[]=[];
  const bindings={Dot:{url:'https://chatgpt.com/dots/stalled',recipient:'Dot'},Instinct:{url:'https://web.whatsapp.com/',recipient:'Instinct'}};
  await checkEgoConnections(dir,{spaceId:4,spaceName:'existing',bindings,allowClaim:false},async(_dir,input)=>{
   calls.push(input.role!);
   assert.equal(input.action,'check');assert.equal(input.allowClaim,false);
   assert.deepEqual(Object.keys(input.bindings),[input.role]);
   if(input.role==='Dot')throw Error('renderer timed out');
   return {roles:{Instinct:{ready:true,detail:'actual chat checked',url:bindings.Instinct.url}}};
  });
  assert.deepEqual(calls,['Dot','Instinct']);
  assert.equal(egoState(dir).roles.Dot?.ready,false);
  assert.equal(egoState(dir).roles.Instinct?.ready,true);
  assert.match(egoState(dir).roles.Dot!.detail,/timed out/);
 }finally{clean(dir);}
});

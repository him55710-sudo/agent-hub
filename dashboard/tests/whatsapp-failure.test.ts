import {test} from 'node:test';import assert from 'node:assert/strict';import {mkdtempSync,rmSync,readFileSync} from 'node:fs';import {join} from 'node:path';import {tmpdir} from 'node:os';import {randomUUID} from 'node:crypto';import {runInNewContext} from 'node:vm';import {parseHTML} from 'linkedom';
import {bindEgoBrowser,queueBrowserJob,browserJobs,browserPhase,beginBrowserProviderRetry,configureBrowser} from '../src/lib/browser-bridge';
import {advanceEgoJob,EgoInvocationHeld} from '../src/lib/ego-bridge';import {createBusSession,enqueueOwnerMessage,claimBusMessage,busWireMessage} from '../src/lib/agent-message-bus';import {egoScript} from '../src/lib/ego-script';
const address='https://web.whatsapp.com/',domSource=readFileSync('../browser-extension/dom.js','utf8');
function fixture(){const dir=mkdtempSync(join(tmpdir(),'whatsapp-failure-'));const session=createBusSession(dir,{id:randomUUID(),projectId:'failure-test',title:'test',participants:['Instinct']});const message=enqueueOwnerMessage(dir,session.id,'Instinct','request',randomUUID());claimBusMessage(dir,message.id);
 bindEgoBrowser(dir,2,{Instinct:{url:address,recipient:'Instinct'},Dot:{url:'https://chatgpt.com/dots/test~actual',recipient:'Dot'}});const job=queueBrowserJob(dir,{id:message.id,role:'Instinct',body:busWireMessage(message,session),origin:{runId:'bus:'+session.id,stepId:message.id,title:'test'}});
 return {dir,job,clean:()=>rmSync(dir,{recursive:true,force:true})};}
test('a WhatsApp error button outside msg-meta is failure evidence, never delivery evidence',()=>{
 const world:any={};runInNewContext(domSource,world);const api=world.AgentHubBrowserDOM;
 const {document}=parseHTML('<div id="main"><span data-testid="conversation-info-header-chat-title">Instinct</span><div data-testid="conversation-compose-box-input" contenteditable="true" aria-label="Instinct에 메시지를 입력하세요"></div><div data-id="actual-failed"><button aria-label="문제가 발생했습니다. 자세히 알아보려면 클릭하세요."></button><div data-pre-plain-text="[12:47] You: ">original body</div></div></div>');
 const job={role:'Instinct',id:randomUUID(),body:'original body',origin:{stepId:randomUUID()}};
 let result=api.observe(api.inspect(document,address,'Instinct'),job);assert.equal(result.outgoing,undefined);assert.equal(result.failed.id,'actual-failed');
 document.querySelector('button')!.remove();result=api.observe(api.inspect(document,address,'Instinct'),job);assert.equal(result.failed,undefined);assert.equal(result.outgoing.id,'actual-failed');
});
test('provider failure corrects an earlier bubble-only observation and retries the same message once',async()=>{
 const {dir,job,clean}=fixture();try{
  const proof={body:job.body,messageId:'same-provider-id',url:address};
  await advanceEgoJob(dir,job.id,async()=>({draftMatches:true}));await advanceEgoJob(dir,job.id,async()=>({outgoing:proof}));
  await advanceEgoJob(dir,job.id,async()=>({failed:proof}));assert.equal(browserJobs(dir)[0].outgoing,undefined);assert.equal(browserJobs(dir)[0].state,'uncertain');
  await advanceEgoJob(dir,job.id,async(_dir,input)=>{assert.equal(input.action,'retry-failed');assert.equal(input.job!.providerFailure!.messageId,proof.messageId);assert.ok(browserJobs(dir)[0].providerRetryAt);return {failed:proof};});
  await advanceEgoJob(dir,job.id,async(_dir,input)=>{assert.equal(input.action,'observe');return {outgoing:proof};});
  assert.equal(browserJobs(dir)[0].state,'sent');assert.equal(browserJobs(dir)[0].providerFailure,undefined);assert.ok(browserJobs(dir)[0].providerRetryAt);
 }finally{clean();}
});
test('retry respects pause, sender and message identity, and a pre-invocation hold does not consume it',async()=>{
 const {dir,job,clean}=fixture();try{
  const proof={body:job.body,messageId:'failed-id',url:address};await advanceEgoJob(dir,job.id,async()=>({draftMatches:true}));await advanceEgoJob(dir,job.id,async()=>({failed:proof}));
  configureBrowser(dir,'pause');assert.throws(()=>beginBrowserProviderRetry(dir,job.id),/한 번/);configureBrowser(dir,'resume');
  await advanceEgoJob(dir,job.id,async()=>{throw new EgoInvocationHeld();});assert.equal(browserJobs(dir)[0].providerRetryAt,undefined);
  browserPhase(dir,job.id,'sent',proof);assert.throws(()=>browserPhase(dir,job.id,'provider-failed',{...proof,messageId:'another-id'}),/다른 메시지/);
 }finally{clean();}
});
test('the generated retry script only clicks the exact failed bubble and its provider dialog',async()=>{
 const id=randomUUID(),body=`request_id: ${id}\n원문`,proof={body,messageId:'failed-proof',url:address,at:new Date().toISOString()};
 const job={id,role:'Instinct' as const,body,target:address,at:proof.at,state:'uncertain' as const,providerFailure:proof,providerRetryAt:proof.at,origin:{runId:id,stepId:id,title:'fixture'}};
 for(const {wrongId,tag} of [{wrongId:false,tag:'button'},{wrongId:false,tag:'div'},{wrongId:true,tag:'div'}]){
  const {document}=parseHTML(`<div id="main"><span data-testid="conversation-info-header-chat-title">Instinct</span><div data-testid="conversation-compose-box-input" contenteditable="true" aria-label="Instinct에 메시지를 입력하세요"></div><div data-id="${wrongId?'other':'failed-proof'}"><${tag} role="button" aria-label="문제가 발생했습니다. 자세히 알아보려면 클릭하세요."></${tag}><div data-pre-plain-text="[12:47] You: ">${body}</div></div></div>`);
  const context:any={document,location:{href:address},argument:undefined};let retries=0;const output:string[]=[];
  const page={url:async()=>address,evaluate:async(fn:Function|string,arg:unknown)=>{context.argument=arg;return runInNewContext(typeof fn==='string'?fn:`(${fn.toString()})(argument)`,context);},waitForSelector:async()=>{},click:async(selector:string)=>{
   if(selector.includes('button[name="다시 시도"]')){retries++;document.querySelector('[role="dialog"]')!.remove();document.querySelector('[data-id] [role="button"]')!.remove();return;}
   assert.ok(selector.startsWith('loc=css:'));assert.ok(document.querySelector(selector.slice(8)),'The actual provider control must match the generated selector.');const dialog=document.createElement('div');dialog.setAttribute('role','dialog');dialog.innerHTML=`메시지가 전송되지 않았습니다.<${tag} role="button">다시 시도</${tag}>`;Object.defineProperty(dialog,'getBoundingClientRect',{value:()=>({height:20})});document.body.append(dialog);
  }};
  await runInNewContext('(async()=>{'+egoScript({spaceId:2,action:'retry-failed',role:'Instinct',job,bindings:{Instinct:{url:address,recipient:'Instinct'}}},domSource)+'})()',{
   listTaskSpaces:async()=>[{id:2,ownership:'agent'}],taskSpace:async()=>({tabs:async()=>[{label:'p1',url:address}],page:()=>page}),console:{log:(s:string)=>output.push(s)},process:{exitCode:0}});
  const result=JSON.parse(output[0].slice(12));assert.equal(retries,wrongId?0:1);assert.equal(!!result.error,wrongId);
 }
});

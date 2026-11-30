import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {startBusCollaboration,readBus,claimBusMessage,markBusDelivery,receiveBusReceipt,busWireMessage,setBusActive,type BusMessage} from '../src/lib/agent-message-bus';
import {collaborationTasks} from '../src/lib/collaboration-view';
import {POST} from '../src/app/api/agent-messages/route';

const participants=['Cue','Instinct','Poke','Vooy','Dot','Pickle'];
function answer(dir:string,message:BusMessage,body:string){
  assert.ok(claimBusMessage(dir,message.id));markBusDelivery(dir,message.id,'delivered');
  receiveBusReceipt(dir,message.id,{agent:message.to,requestId:message.id,providerMessageId:randomUUID(),target:'test-fixture://'+message.to,
    transport:'browser',at:new Date().toISOString(),raw:`AH-DONE ${message.id} ${message.to}\nrequest_id: ${message.id}\n${body}\nAH-END`});
}
function fixture(){const dir=mkdtempSync(join(tmpdir(),'autoss-team-coordination-'));const input={id:randomUUID(),messageId:randomUUID(),projectId:'project-a',title:'출시 준비',participants,
  coordination:{coordinator:'Cue' as const,mode:'team' as const},body:'자료를 모아 최종 실행안을 만들어 주세요.'};return {dir,input,cleanup:()=>rmSync(dir,{recursive:true,force:true})};}

test('a team start is atomic, idempotent after pause, and rejects changed roles or colliding message IDs',()=>{
 const {dir,input,cleanup}=fixture();try{
  assert.throws(()=>startBusCollaboration(dir,{...input,messageId:'invalid'}));assert.equal(readBus(dir).sessions.length,0);
  assert.throws(()=>startBusCollaboration(dir,{...input,participants:['Cue']}));assert.equal(readBus(dir).sessions.length,0);
  const first=startBusCollaboration(dir,input);setBusActive(dir,input.id,false);
  assert.equal(startBusCollaboration(dir,input).message.id,first.message.id);
  assert.throws(()=>startBusCollaboration(dir,{...input,body:'다른 요청'}));
  assert.throws(()=>startBusCollaboration(dir,{...input,participants:['Cue','Dot']}));
  assert.throws(()=>startBusCollaboration(dir,{...input,id:randomUUID()}));
  assert.equal(readBus(dir).sessions.length,1);assert.equal(readBus(dir).messages.length,1);
 }finally{cleanup();}
});

test('Cue can delegate to five peers and final completion waits for every actual return',()=>{
 const {dir,input,cleanup}=fixture();try{
  const {session,message:root}=startBusCollaboration(dir,input);
  assert.equal(session.limits.delegates,5);assert.match(busWireMessage(root,session),/분담과 최종 취합/);
  answer(dir,root,participants.slice(1).map(role=>`[TO: ${role} | DELEGATE]\n${role} 담당 결과와 근거를 제출하세요.\n[END]`).join('\n'));
  const peers=readBus(dir).messages.filter(m=>m.parentTaskId===root.id);assert.equal(peers.length,5);
  let firstWire='';
  for(const [index,peer] of peers.entries()){
    answer(dir,peer,`REAL-${peer.to}`);
    const back=readBus(dir).messages.at(-1)!;
    assert.equal(back.continuation?.replies.length,index+1);
    assert.equal(back.continuation?.waiting.length,peers.length-index-1);
    assert.equal(back.continuation?.request,root.body);
    if(index===0)firstWire=busWireMessage(back,session);
    answer(dir,back,index===peers.length-1?'다섯 동료의 실제 결과를 반영한 최종 실행안':'도착한 결과를 반영했으며 다른 동료 결과를 기다립니다.');
    assert.equal(readBus(dir).messages[0].work,index===peers.length-1?'done':'waiting');
  }
  const state=readBus(dir);assert.equal(state.messages.length,11);
  assert.equal(state.messages[0].answer,'다섯 동료의 실제 결과를 반영한 최종 실행안');
  assert.equal(busWireMessage(state.messages[6],session),firstWire,'later receipts must not mutate an already dispatched wire');
  assert.equal(collaborationTasks(session,state.messages).length,6);
  assert.ok(collaborationTasks(session,state.messages).every(t=>t.state==='done'));
 }finally{cleanup();}
});

test('work overview preserves project scope and distinguishes real approval, delivery, and pause',()=>{
 const {dir,input,cleanup}=fixture();try{
  const {session,message}=startBusCollaboration(dir,input);
  const alien={...message,id:randomUUID(),sessionId:randomUUID(),projectId:'project-b'};
  assert.equal(collaborationTasks(session,[message,alien]).length,1);
  assert.equal(collaborationTasks(session,[message])[0].state,'queued');
  const pending={...message,delivery:'delivered' as const};assert.equal(collaborationTasks(session,[pending])[0].state,'reply');
  const approval={...pending,ownerQuestion:{text:'실제 발송할까요?',status:'open' as const}};
  assert.equal(collaborationTasks(session,[approval])[0].state,'approval');
  assert.equal(collaborationTasks({...session,active:false},[pending])[0].state,'paused');
 }finally{cleanup();}
});

test('gathered collaboration delivers one honest Hub continuation after all peers and never waits on a missing intermediate acknowledgement',()=>{
 const {dir,input,cleanup}=fixture();try{
  const {session,message:root}=startBusCollaboration(dir,{...input,coordination:{...input.coordination,flow:'gather'}});
  answer(dir,root,'[TO: Instinct | DELEGATE]\n조사\n[END]\n[TO: Poke | DELEGATE]\n검토\n[END]');
  const peers=readBus(dir).messages.filter(m=>m.parentTaskId===root.id);
  answer(dir,peers[0],'실제 조사 결과');
  assert.equal(readBus(dir).messages.length,3,'no partial return is sent before the second result');
  answer(dir,peers[1],'실제 검토 결과');
  let state=readBus(dir);assert.equal(state.messages.length,4);
  const merged=state.messages.at(-1)!;
  assert.equal(merged.from,'autoss');assert.equal(merged.control?.kind,'team-results');
  assert.deepEqual(merged.continuation?.replies.map(r=>r.body),['실제 조사 결과','실제 검토 결과']);
  assert.deepEqual(merged.continuation?.waiting,[]);
  assert.match(busWireMessage(merged,session),/Hub가 실제 동료 결과를 모아/);
  assert.equal(merged.receipt,undefined,'a relay is not a fabricated service receipt');
  answer(dir,merged,'실제 조사와 검토를 반영한 최종 결과');
  state=readBus(dir);assert.equal(state.messages[0].work,'done');assert.equal(state.messages[0].answer,'실제 조사와 검토를 반영한 최종 결과');
 }finally{cleanup();}
});

test('a paused incomplete conversation cannot permanently block a new Cue request',()=>{
 const {dir,input,cleanup}=fixture();try{
  const first=startBusCollaboration(dir,input);assert.ok(claimBusMessage(dir,first.message.id));markBusDelivery(dir,first.message.id,'delivered');
  const next=startBusCollaboration(dir,{...input,id:randomUUID(),messageId:randomUUID()});
  assert.equal(claimBusMessage(dir,next.message.id),undefined);
  setBusActive(dir,first.session.id,false);
  assert.ok(claimBusMessage(dir,next.message.id));
  assert.equal(readBus(dir).messages[0].delivery,'delivered','an old unacknowledged message remains honest');
 }finally{cleanup();}
});

test('the collaboration API verifies origin, project and registered peers before durable start',async()=>{
 const {dir,input,cleanup}=fixture();const keys=['AGENT_HUB_LOCAL_DIR','AGENT_HUB_OFFLINE_PREVIEW','AGENT_HUB_LOCAL_PORT'] as const;
 const old=Object.fromEntries(keys.map(key=>[key,process.env[key]]));
 process.env.AGENT_HUB_LOCAL_DIR=dir;process.env.AGENT_HUB_OFFLINE_PREVIEW='1';process.env.AGENT_HUB_LOCAL_PORT='39217';
 const call=(changes:Record<string,unknown>={},origin='http://127.0.0.1:39217')=>POST(new Request('http://127.0.0.1:39217/api/agent-messages',{
   method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({...input,projectId:'hub',action:'collaborate',mode:'team',...changes})}));
 try{
  assert.equal((await call({},'https://untrusted.example')).status,403);
  assert.equal((await call({participants:['Cue','Invented']})).status,409);
  assert.equal((await call({projectId:'does-not-exist'})).status,409);
  assert.equal((await call({mode:'invented'})).status,409);
  assert.equal(readBus(dir).sessions.length,0);
  const accepted=await call();assert.equal(accepted.status,202);const result=await accepted.json();
  assert.equal(result.message.to,'Cue');assert.equal(result.session.coordination.mode,'team');
  assert.equal((await call()).status,202);assert.equal(readBus(dir).messages.length,1);
 }finally{for(const key of keys)if(old[key]===undefined)delete process.env[key];else process.env[key]=old[key];cleanup();}
});

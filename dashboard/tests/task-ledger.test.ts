import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync,rmSync,readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import {spawn} from 'node:child_process';
import {DatabaseSync,backup} from 'node:sqlite';
import { initializeTaskLedger,readTaskLedger,editTaskLedger,taskLedgerEvents } from "../src/lib/task-ledger";
import { createBusSession,enqueueOwnerMessage,readBus,claimBusMessage,expireBusTasks,busMaySend,receiveBusReceipt,answerBusQuestion,stopBusTask,type BusReceipt } from "../src/lib/agent-message-bus";
function setup(){const dir=mkdtempSync(join(tmpdir(),'autoss-ledger-'));const session=createBusSession(dir,{id:randomUUID(),projectId:'a',title:'test',participants:['Cue','Poke'],responseTimeoutMs:60000});
return {dir,session,cleanup:()=>rmSync(dir,{recursive:true,force:true})};}
test('SQLite migration preserves IDs and source bytes, commits one state and audit event, and rolls back failures',()=>{
 const {dir,session,cleanup}=setup();try{
  const m=enqueueOwnerMessage(dir,session.id,'Cue','original',randomUUID()),original=readBus(dir),bytes=readFileSync(join(dir,'agent-message-bus.json'));
  initializeTaskLedger(dir,original);assert.deepEqual(readBus(dir),original);
  claimBusMessage(dir,m.id);assert.equal(readTaskLedger(dir).messages[0].delivery,'dispatching');
  assert.equal(taskLedgerEvents(dir,'a').length,1);
  assert.throws(()=>editTaskLedger(dir,state=>{state.messages[0].body='incorrect';throw Error('interrupt');}));
  assert.equal(readTaskLedger(dir).messages[0].body,'original');assert.equal(taskLedgerEvents(dir,'a').length,1);
  initializeTaskLedger(dir,original);assert.equal(readBus(dir).messages[0].delivery,'dispatching');
  assert.deepEqual(readFileSync(join(dir,'agent-message-bus.json')),bytes);
 }finally{cleanup();}
});
test('concurrent processes cannot lose committed messages; an online backup restores the exact state and events',async()=>{
 const {dir,session,cleanup}=setup();try{
  initializeTaskLedger(dir,readBus(dir));
  const script=`import {enqueueOwnerMessage} from './src/lib/agent-message-bus.ts';import {randomUUID} from 'node:crypto';for(let i=0;i<8;i++)enqueueOwnerMessage(process.env.LEDGER_DIR,process.env.LEDGER_SESSION,'Cue','task '+i,randomUUID());`;
  await Promise.all([0,1].map(()=>new Promise<void>((resolve,reject)=>{
   const child=spawn(process.execPath,['--import','./tests/register.mjs','--input-type=module','-e',script],{env:{...process.env,LEDGER_DIR:dir,LEDGER_SESSION:session.id},stdio:['ignore','ignore','pipe']});
   let errors='';child.stderr.on('data',b=>errors+=b);child.once('error',reject);child.once('exit',code=>code===0?resolve():reject(Error(errors)));
  })));
  const state=readBus(dir);assert.equal(state.messages.length,16);assert.equal(taskLedgerEvents(dir,'a').length,16);
  const db=new DatabaseSync(join(dir,'agent-work-ledger.sqlite')),target=join(dir,'backup.sqlite');
  try{await backup(db,target);}finally{db.close();}
  const restored=new DatabaseSync(target,{readOnly:true});try{
   assert.deepEqual(JSON.parse(restored.prepare('SELECT body FROM runtime_state').get()!.body as string),state);
   assert.equal(restored.prepare('SELECT count(*) AS count FROM task_events').get()!.count,16);
  }finally{restored.close();}
 }finally{cleanup();}
});
test('expired requests release the role without re-sending; late delegation stays evidence and cannot start children',()=>{
 const {dir,session,cleanup}=setup();try{
  const m=enqueueOwnerMessage(dir,session.id,'Cue','test',randomUUID());const sent=claimBusMessage(dir,m.id)!;
  expireBusTasks(dir,Date.parse(sent.attemptAt!)+60001);
  assert.equal(readBus(dir).messages[0].stopped?.kind,'timeout');assert.equal(busMaySend(dir,'bus:'+session.id,m.id),false);
  assert.equal(claimBusMessage(dir,m.id),undefined);
  receiveBusReceipt(dir,m.id,{agent:'Cue',requestId:m.id,target:'fixture',providerMessageId:'late-1',transport:'browser',at:new Date().toISOString(),
   raw:`AH-DONE ${m.id} Cue\nrequest_id: ${m.id}\n[TO: Poke]\nlate request\n[END]\nAH-END`});
  assert.equal(readBus(dir).messages.length,1);assert.equal(readBus(dir).messages[0].lateReceipts?.length,1);
  const next=enqueueOwnerMessage(dir,session.id,'Cue','new task',randomUUID());assert.ok(claimBusMessage(dir,next.id));
 }finally{cleanup();}
});
test('MCP approval uses the existing owner inbox and continuation, while owner waiting does not expire',()=>{
 const {dir,session,cleanup}=setup();try{
  const m=enqueueOwnerMessage(dir,session.id,'Poke','calculate',randomUUID());claimBusMessage(dir,m.id,'api-mcp');
  const structured={kind:'approval' as const,text:'계산해도 될까요?\n'+'승인 범위와 조건을 원문으로 보관합니다. '.repeat(300),eventId:randomUUID(),providerUser:'real-provider-user'};
  const proof:BusReceipt={agent:'Poke',requestId:m.id,target:'poke-mcp:real-provider-user',providerMessageId:structured.eventId,transport:'api-mcp',at:new Date().toISOString(),raw:JSON.stringify(structured),structured};
  receiveBusReceipt(dir,m.id,proof);assert.equal(readBus(dir).messages[0].ownerQuestion?.text,structured.text);
  assert.equal(expireBusTasks(dir,Date.now()+86400000),0);
  const id=randomUUID(),answer=answerBusQuestion(dir,m.id,'계산만 승인',id);
  assert.equal(answer.connector,'api-mcp');assert.match(answer.continuation!.replies[0].body,/계산해도/);
  assert.equal(answerBusQuestion(dir,m.id,'계산만 승인',id).id,id);
  stopBusTask(dir,answer.id);assert.equal(busMaySend(dir,'bus:'+session.id,answer.id),false);
 }finally{cleanup();}
});

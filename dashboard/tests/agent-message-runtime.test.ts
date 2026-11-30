import {test} from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {randomUUID} from "node:crypto";
import {AgentRegistry,type AgentAdapter} from "../src/lib/agent-registry";
import {createMessagePump} from "../src/lib/agent-message-runtime";
import {createBusSession,enqueueOwnerMessage,readBus,recoverBusDispatches,type BusMessage,type BusReceipt} from "../src/lib/agent-message-bus";
const roles=["Cue","Instinct","Poke"];
function proof(message:BusMessage,body:string):BusReceipt {
  return {agent:message.to,requestId:message.id,providerMessageId:"fixture-"+message.id,target:"test-fixture://"+message.to,
    transport:"browser",at:new Date().toISOString(),raw:`[FROM:${message.to}]\nAH-DONE ${message.id} ${message.to}\nrequest_id: ${message.id}\n${body}\nAH-END`};
}
function adapter(id:string,overrides:Partial<AgentAdapter>={}):AgentAdapter {
  return {id,transport:"browser",async healthCheck(){return{state:"ready"};},getCapabilities:()=>({messages:true,files:false,usage:false}),
    async getUsage(){return{limited:false,remaining:null};},async submit(){return{delivery:"accepted"};},async observe(){return{};},...overrides};
}
function setup() {
  const dir=mkdtempSync(join(tmpdir(),"autoss-message-runtime-"));
  const session=createBusSession(dir,{id:randomUUID(),projectId:"test",title:"전송 실행기 검증",participants:roles});
  return{dir,session,cleanup:()=>rmSync(dir,{recursive:true,force:true})};
}
test("the queue pump executes nested delegation and automatic returns through registered adapters",async()=>{
  const {dir,session,cleanup}=setup();
  try {
    const submissions:string[]=[], registry=new AgentRegistry();
    for(const role of roles)registry.register(adapter(role,{async submit(message){
      submissions.push(message.id);
      const body=message.from==="owner"?"[TO: Instinct]\n동료 질문\n[END]":
        message.to==="Instinct"&&message.type==="ASK"?"[TO: Poke | DELEGATE]\n추가 질문\n[END]":"실제 어댑터 계약 테스트 응답";
      return{receipt:proof(message,body)};
    }}));
    const root=enqueueOwnerMessage(dir,session.id,"Cue","요청",randomUUID()),pump=createMessagePump(dir,registry);
    for(let i=0;i<7;i++)await pump.tick();
    assert.equal(readBus(dir).messages.find(m=>m.id===root.id)!.work,"done");
    assert.equal(submissions.length,5);assert.equal(new Set(submissions).size,5);
    assert.equal(readBus(dir).messages.some(m=>m.type==="DONE"),true);
  }finally{cleanup();}
});
test("a lost transport acknowledgement is reconciled after restart without submitting twice",async()=>{
  const {dir,session,cleanup}=setup();
  try {
    let sends=0,reads=0;
    const registry=new AgentRegistry().register(adapter("Cue",{async submit(){sends++;throw Error("Lost acknowledgement after send");},
      async observe(message){reads++;return{receipt:proof(message,"送信済みの原文\n한국어 원문도 보존")};}}));
    const root=enqueueOwnerMessage(dir,session.id,"Cue","요청",randomUUID());
    await createMessagePump(dir,registry).tick();
    assert.equal(readBus(dir).messages[0].delivery,"uncertain");
    recoverBusDispatches(dir);await createMessagePump(dir,registry).tick();
    assert.equal(sends,1);assert.equal(reads,1);
    assert.equal(readBus(dir).messages.find(m=>m.id===root.id)!.answer,"送信済みの原文\n한국어 원문도 보존");
  }finally{cleanup();}
});
test("overlapping ticks cannot double claim a role, and a slow provider does not stall another provider",async()=>{
  const {dir,session,cleanup}=setup();
  let finish!:()=>void; const pending=new Promise<void>(resolve=>{finish=resolve;});
  try {
    let calls=0;
    const registry=new AgentRegistry().register(adapter("Cue",{async submit(message,_session,progress){calls++;
      progress?.({delivery:"dispatching",issue:"실제 앱 대화·입력칸 확인 중"});
      await pending;return{receipt:proof(message,"Cue 결과")};}}))
      .register(adapter("Instinct",{async submit(message){return{receipt:proof(message,"Instinct 결과")};}}));
    enqueueOwnerMessage(dir,session.id,"Cue","요청 1",randomUUID());
    const fast=enqueueOwnerMessage(dir,session.id,"Instinct","요청 2",randomUUID());
    const pump=createMessagePump(dir,registry),first=pump.tick();
    await pump.tick();await new Promise(resolve=>setImmediate(resolve));
    assert.equal(calls,1);assert.equal(readBus(dir).messages.find(m=>m.id===fast.id)!.work,"done");
    assert.equal(readBus(dir).messages.find(m=>m.to==="Cue")!.issue,"실제 앱 대화·입력칸 확인 중");
    finish();await first;
    assert.equal(pump.busy.size,0);
  }finally{finish();cleanup();}
});

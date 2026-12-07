import { test } from "node:test";
import assert from "node:assert/strict";
import { busOwnerQuestions, busReplyWarning, replyWarningAfterMs,replyPacket } from "../src/lib/agent-message-bus";
import { readQuestions } from "../src/lib/question-inbox";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { answerBusQuestion, busMaySend, busSessionMaySend, busRouteMetrics, busWireMessage, claimBusMessage, createBusSession, enqueueOwnerMessage, setStudioBusLease,
  markBusDelivery, parsePeerCommands, readBus, receiveBusReceipt, recoverBusDispatches, setBusActive,
  type BusMessage, type BusReceipt } from "../src/lib/agent-message-bus";

const agents = ["Cue","Instinct","Poke","Dot","Pickle","Vooy"];
function fixture() {
  const dir = mkdtempSync(join(tmpdir(),"autoss-message-bus-"));
  const session = createBusSession(dir,{id:randomUUID(),projectId:"project-a",title:"실제 전달 엔진 단위 검증",participants:agents});
  return {dir,session,cleanup:()=>rmSync(dir,{recursive:true,force:true})};
}
function receipt(message: BusMessage, body: string): BusReceipt {
  return {agent:message.to,requestId:message.id,providerMessageId:randomUUID(),target:"test-fixture://"+message.to,
    transport:"browser",at:new Date().toISOString(),
    raw:`[FROM:${message.to}]\nAH-DONE ${message.id} ${message.to}\nrequest_id: ${message.id}\n${body}\nAH-END`};
}
function answer(dir: string, message: BusMessage, body: string) {
  const claimed = claimBusMessage(dir,message.id); assert.ok(claimed);
  markBusDelivery(dir,message.id,"delivered");
  receiveBusReceipt(dir,message.id,receipt(claimed,body));
}

test("Studio requests require a short live fence while private sessions keep their own controls", () => {
  const { dir, session: privateSession, cleanup } = fixture();
  try {
    const id = randomUUID(), first = randomUUID(), replacement = randomUUID();
    createBusSession(dir, { id, projectId: "hub", title: "AUTOSS Studio · Cue · work", participants: ["Cue"] });
    const message = enqueueOwnerMessage(dir, id, "Cue", "local test only", id);
    assert.equal(claimBusMessage(dir, id), undefined);
    assert.equal(busMaySend(dir, "bus:" + id, id), false);
    const now = Date.now();
    assert.throws(() => setStudioBusLease(dir, privateSession.id, first, now + 5000, now));
    assert.throws(() => setStudioBusLease(dir, id, first, now + 60_000, now));
    setStudioBusLease(dir, id, first, now + 5000, now);
    const studioSession = readBus(dir).sessions.find(s => s.id === id)!;
    assert.equal(busSessionMaySend(dir, studioSession, now + 4999), true);
    assert.equal(busSessionMaySend(dir, studioSession, now + 5000), false);
    assert.throws(() => setStudioBusLease(dir, id, replacement, now + 5500, now));
    assert.equal(claimBusMessage(dir, id)?.delivery, "dispatching");
    assert.equal(busMaySend(dir, "bus:" + id, id), true);
    setStudioBusLease(dir, id, first, 0);
    assert.equal(busMaySend(dir, "bus:" + id, id), false);
    setStudioBusLease(dir, id, replacement, now + 5000, now);
    setStudioBusLease(dir, id, first, 0);
    assert.equal(busMaySend(dir, "bus:" + id, id), true);
    setStudioBusLease(dir, id, replacement, 0);
    const another = enqueueOwnerMessage(dir, privateSession.id, "Cue", "private fixture", randomUUID());
    assert.equal(claimBusMessage(dir, another.id)?.delivery, "dispatching");
    receiveBusReceipt(dir, id, receipt(message, "A late receipt from an already dispatched request."));
    assert.equal(readBus(dir).messages.find(m => m.id === id)?.delivery, "received");
  } finally { cleanup(); }
});
test("nested peer questions return Poke to Instinct and then Cue without a mail stage",()=>{
  const {dir,session,cleanup}=fixture();
  try {
    const root=enqueueOwnerMessage(dir,session.id,"Cue","공식 자료로 기획 검토",randomUUID());
    answer(dir,root,"[TO: Instinct]\n자료를 조사해 줘.\n[END]");
    const instinct=readBus(dir).messages.at(-1)!;
    assert.deepEqual([instinct.from,instinct.to,instinct.parentTaskId],["Cue","Instinct",root.id]);
    answer(dir,instinct,"[TO: Poke | DELEGATE]\n집계 범위를 검증해 줘.\n[END]");
    const poke=readBus(dir).messages.at(-1)!;
    answer(dir,poke,"두 통계의 집계 범위가 다릅니다. 원문 수치 1,234와 URL을 보존합니다.");
    const backToInstinct=readBus(dir).messages.at(-1)!;
    assert.deepEqual([backToInstinct.from,backToInstinct.to,backToInstinct.taskId,backToInstinct.replyTo],
      ["Poke","Instinct",instinct.id,poke.id]);
    answer(dir,backToInstinct,"검증을 반영한 조사 결과 원문입니다.");
    const backToCue=readBus(dir).messages.at(-1)!;
    assert.deepEqual([backToCue.from,backToCue.to,backToCue.taskId],["Instinct","Cue",root.id]);
    answer(dir,backToCue,"실제 동료 조사에 근거한 최종 기획입니다.");
    const state=readBus(dir), done=state.messages.find(m=>m.id===root.id)!;
    assert.equal(done.work,"done"); assert.equal(done.answer,"실제 동료 조사에 근거한 최종 기획입니다.");
    assert.equal(state.messages.length,5);
    assert.equal(state.messages.every(m=>m.projectId==="project-a" && m.delivery==="received"),true);
  } finally {cleanup();}
});

test("WhatsApp paragraph spacing preserves the raw receipt and exact sender/request checks",()=>{
 const {dir,session,cleanup}=fixture();try{
  const root=enqueueOwnerMessage(dir,session.id,"Instinct","직접 동료 질문",randomUUID());
  const claimed=claimBusMessage(dir,root.id)!;
  const peer="[TO: Poke]\n\n검증 원문  그대로\n\n[END]";
  const raw=`[FROM:Instinct]\n\nAH-DONE ${root.id} Instinct\n\nrequest_id: ${root.id}\n\n${peer}\n\nAH-END`;
  assert.equal(replyPacket(raw,root.id,'Instinct'),`\n${peer}\n`);
  assert.equal(replyPacket(raw,randomUUID(),'Instinct'),undefined);
  assert.equal(replyPacket(raw,root.id,'Cue'),undefined);
  assert.equal(replyPacket('quoted\n'+raw,root.id,'Instinct'),undefined);
  assert.equal(replyPacket(raw.replace(peer,peer+'\nrequest_id: '+root.id),root.id,'Instinct'),undefined);
  const proof={...receipt(claimed,'unused'),raw};
  receiveBusReceipt(dir,root.id,proof);
  const state=readBus(dir);
  assert.equal(state.messages[0].receipt!.raw,raw);
  assert.equal(state.messages.at(-1)!.from,'Instinct');
  assert.equal(state.messages.at(-1)!.to,'Poke');
  assert.equal(state.messages.at(-1)!.body,'\n검증 원문  그대로\n');
 }finally{cleanup();}
});

test("a continuation asking its waiting requester gets one explicit format correction, never a guessed answer or cycle",()=>{
 const {dir,session,cleanup}=fixture();try{
  const root=enqueueOwnerMessage(dir,session.id,'Cue','같은 프로젝트의 왕복',randomUUID());
  answer(dir,root,'[TO: Instinct]\nPoke에게 실제 답을 받아 주세요.\n[END]');
  const task=readBus(dir).messages.at(-1)!;
  answer(dir,task,'[TO: Poke]\n실제 검증 결과를 주세요.\n[END]');
  const peer=readBus(dir).messages.at(-1)!;
  answer(dir,peer,'ACTUAL_PEER_RESULT');
  const back=readBus(dir).messages.at(-1)!;
  answer(dir,back,'[TO: Cue]\nACTUAL_PEER_RESULT\n[END]');
  let state=readBus(dir),correction=state.messages.at(-1)!;
  assert.equal(correction.from,'autoss');assert.equal(correction.to,'Instinct');
  assert.equal(correction.control!.kind,'return-format');assert.equal(correction.taskId,task.id);
  assert.equal(state.messages.filter(m=>m.to==='Cue').length,1);
  assert.equal(state.messages.find(m=>m.id===task.id)!.work,'waiting');
  assert.match(state.messages.find(m=>m.id===back.id)!.receipt!.raw,/\[TO: Cue\]/);
  assert.equal(state.messages.some(m=>m.control?.kind==='delivery-blocked'),false);
  answer(dir,correction,'ACTUAL_PEER_RESULT');
  const final=readBus(dir).messages.at(-1)!;
  assert.equal(final.from,'Instinct');assert.equal(final.to,'Cue');assert.equal(final.body,'ACTUAL_PEER_RESULT');
  answer(dir,final,'ACTUAL_PEER_RESULT');
  state=readBus(dir);assert.equal(state.messages.find(m=>m.id===root.id)!.work,'done');
  assert.equal(state.messages.filter(m=>m.control?.kind==='return-format').length,1);
 }finally{cleanup();}
});
test("restart preserves an ambiguous send and does not make it eligible for sending again",()=>{
  const {dir,session,cleanup}=fixture();
  try {
    const id=randomUUID(), root=enqueueOwnerMessage(dir,session.id,"Cue","본문\n원문  그대로",id);
    assert.equal(enqueueOwnerMessage(dir,session.id,"Cue",root.body,id).id,id);
    assert.throws(()=>enqueueOwnerMessage(dir,session.id,"Poke",root.body,id),/다른 대화/);
    assert.ok(claimBusMessage(dir,id)); assert.equal(recoverBusDispatches(dir),1);
    assert.equal(readBus(dir).messages[0].delivery,"uncertain");
    assert.equal(claimBusMessage(dir,id),undefined);
    assert.throws(()=>markBusDelivery(dir,id,"queued"),/자동 재발송/);
    const proof=receipt(root,"실제 수신 확인 결과"); receiveBusReceipt(dir,id,proof); receiveBusReceipt(dir,id,proof);
    assert.equal(readBus(dir).messages.length,1);
    assert.throws(()=>receiveBusReceipt(dir,id,{...proof,raw:proof.raw+"changed"}),/바꿀 수 없/);
  } finally {cleanup();}
});
test("the binding, request, project and raw packet must agree before peer commands run",()=>{
  const {dir,session,cleanup}=fixture();
  try {
    const root=enqueueOwnerMessage(dir,session.id,"Cue","요청",randomUUID()); claimBusMessage(dir,root.id);
    const proof=receipt(root,"[TO: Poke]\n전달\n[END]");
    for (const patch of [{agent:"Vooy"},{requestId:randomUUID()},{target:""},{providerMessageId:""},
      {raw:proof.raw.replace(root.id,randomUUID())},{at:"2000-01-01T00:00:00Z"}]) {
      assert.throws(()=>receiveBusReceipt(dir,root.id,{...proof,...patch}));
      assert.equal(readBus(dir).messages.length,1);
    }
    assert.equal(busMaySend(dir,"bus:"+session.id,root.id,{role:"Cue",body:busWireMessage(root,session)}),true);
    assert.equal(busMaySend(dir,"bus:"+randomUUID(),root.id),false);
    assert.equal(busMaySend(dir,"bus:"+session.id,root.id,{role:"Poke",body:busWireMessage(root,session)}),false);
    setBusActive(dir,session.id,false);
    assert.equal(busMaySend(dir,"bus:"+session.id,root.id),false);
    assert.throws(()=>receiveBusReceipt(dir,root.id,proof),/중지/);
  } finally {cleanup();}
});
test("quoted examples do not become commands, and forwarded question bodies retain their original text",()=>{
  assert.deepEqual(parsePeerCommands("```text\n[TO: Poke]\n예시\n[END]\n```\n> [TO: Dot]\n> 인용\n> [END]"),[]);
  const text=" 첫 줄  \n> 그대로 전달할 인용문\n원문 끝 ";
  assert.deepEqual(parsePeerCommands("[TO: Vooy]\n"+text+"\n[END]"),[{to:"Vooy",type:"ASK",body:text}]);
  assert.throws(()=>parsePeerCommands("[TO: Unknown human]\n대상 불명\n[END]"));
  assert.throws(()=>parsePeerCommands("[TO: Poke]\n끝나지 않은 스트림"));
});

test("operator observed native receipts retain their separate provenance and binding checks",()=>{
 const {dir,session,cleanup}=fixture();try{
  const root=enqueueOwnerMessage(dir,session.id,"Cue","native fixture",randomUUID());claimBusMessage(dir,root.id);
  const proof:BusReceipt={...receipt(root,"실제 앱에서 확인한 결과"),transport:"native-observed"};
  assert.throws(()=>receiveBusReceipt(dir,root.id,proof),/원문 증거/);
  proof.observation={app:"test-native-app",conversation:proof.target,method:"operator-cua",evidenceHash:"a".repeat(64)};
  assert.throws(()=>receiveBusReceipt(dir,root.id,{...proof,agent:"Vooy"}),/일치하지/);
  assert.throws(()=>receiveBusReceipt(dir,root.id,{...proof,observation:{...proof.observation!,conversation:"other"}}),/원문 증거/);
  receiveBusReceipt(dir,root.id,proof);
  assert.deepEqual(readBus(dir).messages[0].receipt,proof);
  assert.equal(readBus(dir).messages[0].work,"done");
 }finally{cleanup();}
});
test("unknown recipients, duplicates and a return dependency cycle enqueue no partial subset",()=>{
  for (const body of ["[TO: Poke]\n질문\n[END]\n[TO: Unknown]\n질문\n[END]",
    "[TO: Poke]\n질문\n[END]\n[TO: Poke]\n질문\n[END]"]) {
    const {dir,session,cleanup}=fixture();
    try {const root=enqueueOwnerMessage(dir,session.id,"Cue","요청",randomUUID()); answer(dir,root,body);
      assert.equal(readBus(dir).messages.length,1);assert.equal(readBus(dir).messages[0].work,"blocked");}
    finally {cleanup();}
  }
  const {dir,session,cleanup}=fixture();
  try {
    const root=enqueueOwnerMessage(dir,session.id,"Cue","요청",randomUUID()); answer(dir,root,"[TO: Instinct]\n질문\n[END]");
    answer(dir,readBus(dir).messages.at(-1)!,"[TO: Cue]\n서로 기다리는 질문\n[END]");
    assert.equal(readBus(dir).messages.length,3);
    assert.match(readBus(dir).messages.find(m=>m.to==="Instinct")!.issue!,/순환/);
    assert.equal(readBus(dir).messages.at(-1)!.from,"autoss");
  } finally {cleanup();}
});
test("all thirty directed routes preserve the requester and project in isolated transport fixtures",()=>{
  const {dir,cleanup}=fixture();
  try {
    for(const from of agents)for(const to of agents)if(from!==to){
      const session=createBusSession(dir,{id:randomUUID(),projectId:"project-a",title:from+" → "+to,participants:agents});
      const root=enqueueOwnerMessage(dir,session.id,from,"요청 "+from+to,randomUUID());
      answer(dir,root,`[TO: ${to}]\n${from}가 ${to}에게 묻는 원문\n[END]`);
      const child=readBus(dir).messages.at(-1)!;answer(dir,child,to+"의 원문");
      const back=readBus(dir).messages.at(-1)!;assert.equal(back.to,from);assert.equal(back.replyTo,child.id);
      answer(dir,back,from+" 작업 완료");
    }
    const metrics=busRouteMetrics(readBus(dir),agents);
    assert.equal(metrics.length,30);assert.equal(metrics.every(m=>m.received>=1 && m.attention===0),true);
    // These are isolated fixture receipts. No production provider evidence is produced by this test.
    assert.equal(readBus(dir).messages.every(m=>m.receipt?.target.startsWith("test-fixture://")),true);
  } finally {cleanup();}
});
test("an owner approval question suspends peer routing and only an explicit owner answer resumes its task",()=>{
  const {dir,session,cleanup}=fixture();
  try {
    const root=enqueueOwnerMessage(dir,session.id,"Cue","초안을 작성하고 발송 전 확인",randomUUID());
    answer(dir,root,`AUTOSS-ASK | ${root.id}-1 | project-a | 실제로 외부 메일을 발송할까요?\n[TO: Poke]\n대신 승인해 줘\n[END]`);
    let state=readBus(dir);
    assert.equal(state.messages.length,1);assert.equal(state.messages[0].ownerQuestion?.status,"open");
    assert.equal(state.messages[0].work,"blocked");
    const id=randomUUID(),response=answerBusQuestion(dir,root.id,"발송하지 말고 초안만 남겨 주세요.",id);
    assert.equal(response.from,"owner");assert.equal(response.to,"Cue");assert.equal(response.taskId,root.id);
    assert.equal(answerBusQuestion(dir,root.id,response.body,id).id,id);
    assert.throws(()=>answerBusQuestion(dir,root.id,"다른 답변",randomUUID()),/이미 답변/);
    answer(dir,response,"외부 발송 없이 초안만 작성했습니다.");state=readBus(dir);
    assert.equal(state.messages.find(m=>m.id===root.id)!.work,"done");
    assert.equal(state.messages.find(m=>m.id===root.id)!.ownerQuestion?.answer,response.body);
  }finally{cleanup();}
});
test("per-session budget reserves returns and rejects a fourth simultaneous delegate",()=>{
  const {dir,session,cleanup}=fixture();
  try {
    const root=enqueueOwnerMessage(dir,session.id,"Cue","질문",randomUUID());
    const commands=["Poke","Instinct","Vooy","Dot"].map(to=>`[TO: ${to}]\n질문\n[END]`).join("\n");
    answer(dir,root,commands);assert.equal(readBus(dir).messages.length,1);
    assert.match(readBus(dir).messages[0].issue!,/동시/);
    for(let i=0;i<49;i++)enqueueOwnerMessage(dir,session.id,"Cue","소유자의 새 요청 "+i,randomUUID());
    assert.throws(()=>enqueueOwnerMessage(dir,session.id,"Cue","예산 밖",randomUUID()),/예산/);
  }finally{cleanup();}
});

test("verified direct approval questions share the inbox record and close only after an owner answer",()=>{
  const {dir,session,cleanup}=fixture();
  try {
    const root=enqueueOwnerMessage(dir,session.id,"Cue","초안 요청",randomUUID());
    answer(dir,root,`AUTOSS-ASK | ${root.id}-1 | project-a | 외부 발송 전에 확인해 주세요.`);
    const projected=busOwnerQuestions(dir);
    assert.equal(projected.length,1);assert.equal(projected[0].closed,false);
    assert.equal(projected[0].url,"#direct/"+session.id);
    assert.equal(readQuestions(dir,false).items.find(q=>q.id===projected[0].id)?.source,"직접 협업");
    answerBusQuestion(dir,root.id,"발송 없이 초안을 보관하세요.",randomUUID());
    assert.equal(busOwnerQuestions(dir)[0].id,projected[0].id);
    assert.equal(readQuestions(dir,false).items.find(q=>q.id===projected[0].id)?.closed,true);
  }finally{cleanup();}
});

test("slow replies warn without asserting a quota failure or changing delivery evidence",()=>{
  const {dir,session,cleanup}=fixture();
  try {
    const root=enqueueOwnerMessage(dir,session.id,"Cue","질문",randomUUID());
    assert.equal(busReplyWarning(root),undefined);
    const claimed=claimBusMessage(dir,root.id)!;
    const start=Date.parse(claimed.attemptAt!);
    assert.equal(busReplyWarning(claimed,start+replyWarningAfterMs-1),undefined);
    assert.match(busReplyWarning(claimed,start+replyWarningAfterMs)!,/자동 재발송하지 않/);
    assert.equal(busReplyWarning({...claimed,delivery:"received"},start+replyWarningAfterMs),undefined);
    assert.equal(readBus(dir).messages[0].delivery,"dispatching");
  }finally{cleanup();}
});

test("an independent owner turn may ask the same question without replaying the older task",()=>{
 const {dir,session,cleanup}=fixture();try{
  for(let turn=0;turn<2;turn++){
   const root=enqueueOwnerMessage(dir,session.id,"Cue","현재 상태를 다시 확인",randomUUID());
   answer(dir,root,"[TO: Instinct]\n현재 상태를 확인해 주세요.\n[END]");
   const child=readBus(dir).messages.at(-1)!;assert.equal(child.to,"Instinct");
   assert.equal(child.parentTaskId,root.id);answer(dir,child,"현재 상태 확인 "+turn);
   answer(dir,readBus(dir).messages.at(-1)!,"현재 확인 결과 "+turn);
   assert.equal(readBus(dir).messages.find(m=>m.id===root.id)!.work,"done");
  }
 }finally{cleanup();}
});

test("a blocked child returns an explicit router notice rather than an invented agent answer",()=>{
 const {dir,session,cleanup}=fixture();try{
  const root=enqueueOwnerMessage(dir,session.id,"Cue","동료와 확인",randomUUID());
  answer(dir,root,"[TO: Instinct]\n추가 확인\n[END]");
  const child=readBus(dir).messages.at(-1)!;
  answer(dir,child,"[TO: MissingAgent]\n확인\n[END]");
  const notice=readBus(dir).messages.at(-1)!;
  assert.equal(notice.from,"autoss");assert.equal(notice.to,"Cue");assert.equal(notice.type,"BLOCKED");
  assert.equal(notice.control?.sourceMessageId,child.id);assert.equal(notice.receipt,undefined);
  assert.match(busWireMessage(notice,session),/Hub의 전달 오류 알림/);
  answer(dir,notice,"동료 전달이 막혀 필요한 확인 사항을 정리했습니다.");
  assert.equal(readBus(dir).messages.find(m=>m.id===root.id)!.answer,"동료 전달이 막혀 필요한 확인 사항을 정리했습니다.");
 }finally{cleanup();}
});

test("all parallel peer replies must be processed before the parent task is completed",()=>{
 const {dir,session,cleanup}=fixture();try{
  const root=enqueueOwnerMessage(dir,session.id,"Cue","두 동료와 확인",randomUUID());
  answer(dir,root,"[TO: Instinct]\n첫 확인\n[END]\n[TO: Poke]\n두 번째 확인\n[END]");
  const children=readBus(dir).messages.filter(m=>m.parentTaskId===root.id);
  for(const child of children)answer(dir,child,child.to+"의 실제 답");
  const returns=readBus(dir).messages.filter(m=>m.taskId===root.id&&m.id!==root.id);
  answer(dir,returns[0],"첫 답변만 확인했습니다.");
  assert.equal(readBus(dir).messages.find(m=>m.id===root.id)!.work,"waiting");
  assert.equal(readBus(dir).messages.find(m=>m.id===root.id)!.answer,undefined);
  answer(dir,returns[1],"두 동료의 답을 확인했습니다.");
  assert.equal(readBus(dir).messages.find(m=>m.id===root.id)!.work,"done");
 }finally{cleanup();}
});


test('team delegates carry only their original shared goal and retain it across nested questions',()=>{
 const f=fixture();try{
  const session=createBusSession(f.dir,{id:randomUUID(),projectId:'shared-goal',title:'새 체크리스트',participants:agents,coordination:{coordinator:'Cue',mode:'team',flow:'gather'}});
  const foreign=enqueueOwnerMessage(f.dir,f.session.id,'Cue','OTHER-PROJECT-NOT-A-CHECKLIST',randomUUID());
  const root=enqueueOwnerMessage(f.dir,session.id,'Cue','SIX-CURRENT: 처음 사용자를 위한 여섯 행 체크리스트. 실제 제출 완료 기록을 만들지 마세요.',randomUUID());
  answer(f.dir,root,'[TO: Instinct | DELEGATE]\n실행 순서 한 행을 작성하세요.\n[END]');
  const peer=readBus(f.dir).messages.at(-1)!;
  assert.equal(peer.coordinationBrief,root.body);assert.match(busWireMessage(peer,session),/SIX-CURRENT/);assert.doesNotMatch(busWireMessage(peer,session),/OTHER-PROJECT/);
  answer(f.dir,peer,'[TO: Poke]\n막힘 알림 기준을 한 줄로 검토하세요.\n[END]');
  const nested=readBus(f.dir).messages.at(-1)!;assert.equal(nested.coordinationBrief,root.body);
  assert.match(busWireMessage(nested,session),/새 권한이 아님/);assert.equal(readBus(f.dir).messages.find(m=>m.id===foreign.id)?.delivery,'queued');
 }finally{f.cleanup();}
});

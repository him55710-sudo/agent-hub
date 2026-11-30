import {test} from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync,rmSync,unlinkSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {randomUUID} from "node:crypto";
import {activitySnapshot,collectActivity} from "../src/lib/agent-activity";
import {writeTeamJson} from "../src/lib/team-feed";
import {busFile,busWireMessage,claimBusMessage,createBusSession,enqueueOwnerMessage,markBusDelivery,readBus,receiveBusReceipt} from "../src/lib/agent-message-bus";
import {pokeTelegramWeb} from "../src/lib/messenger-replies";

test("direct transport history repairs its project in place without guessing from the text or duplicating archived rows",()=>{
 const dir=mkdtempSync(join(tmpdir(),"autoss-bus-activity-"));
 try{
  const session=createBusSession(dir,{id:randomUUID(),projectId:"alpha",title:"Alpha 협업",participants:["Cue","Instinct"]});
  const message=enqueueOwnerMessage(dir,session.id,"Cue","Beta 프로젝트와 관련된 문구를 검토하세요.",randomUUID());
  const attempted=claimBusMessage(dir,message.id)!;
  const raw=`AH-DONE ${message.id} Cue\nrequest_id: ${message.id}\nBeta 프로젝트 검토 결과\nAH-END`;
  const at=new Date().toISOString();
  receiveBusReceipt(dir,message.id,{agent:"Cue",requestId:message.id,providerMessageId:"actual-cue-reply",target:"bound-cue",transport:"android",at,raw});
  const state=readBus(dir);unlinkSync(join(dir,busFile));
  writeTeamJson(dir,"project-folders.json",[{id:"alpha",title:"Alpha"},{id:"beta",title:"Beta 프로젝트"}]);
  writeTeamJson(dir,"android-jobs.json",[{id:message.id,role:"Cue",state:"reply",at:attempted.attemptAt,body:busWireMessage(message,session),
    wireText:"actual wire",reply:raw,replyAt:at,origin:{runId:"bus:"+session.id,stepId:message.id,title:session.title,from:"team"}}]);
  const legacy=collectActivity(dir);assert.equal(legacy.length,2);assert.ok(legacy.every(row=>!row.directSessionId));
  writeTeamJson(dir,busFile,state);
  const repaired=collectActivity(dir);
  assert.deepEqual(repaired.map(row=>row.id),legacy.map(row=>row.id));
  assert.deepEqual(repaired.map(row=>row.body),legacy.map(row=>row.body));
  assert.ok(repaired.every(row=>row.project==="alpha"&&row.directSessionId===session.id&&row.title===session.title&&row.stepId===message.id));
  assert.ok(activitySnapshot(dir).records.every(row=>row.project==="alpha"));
  assert.deepEqual(collectActivity(dir),repaired);

  const other=enqueueOwnerMessage(dir,session.id,"Instinct","different question",randomUUID());
  writeTeamJson(dir,"browser-jobs.json",[{id:other.id,role:"Instinct",state:"attention",at,target:"https://web.whatsapp.com/",
    body:busWireMessage(other,session)+" changed",origin:{runId:"bus:"+session.id,stepId:other.id,title:session.title}}]);
  assert.ok(collectActivity(dir).filter(row=>row.jobId===other.id).every(row=>!row.directSessionId));
 }finally{assert.ok(dir.startsWith(join(tmpdir(),"autoss-bus-activity-")));rmSync(dir,{recursive:true,force:true});}
});

test("Poke API acceptance and its real Telegram receipt remain separate and share the canonical direct project",()=>{
 const dir=mkdtempSync(join(tmpdir(),"autoss-bus-poke-activity-"));
 try{
  const session=createBusSession(dir,{id:randomUUID(),projectId:"alpha",title:"Alpha API 협업",participants:["Poke"]});
  const message=enqueueOwnerMessage(dir,session.id,"Poke","reply once",randomUUID());
  assert.equal(collectActivity(dir).length,0);
  claimBusMessage(dir,message.id);markBusDelivery(dir,message.id,"accepted");
  const accepted=collectActivity(dir);assert.equal(accepted.length,1);assert.equal(accepted[0].direction,"outgoing");
  const working=activitySnapshot(dir);
  assert.equal(working.agents.find(agent=>agent.role==="Poke")!.assigned.length,1);
  assert.equal(working.running.find(item=>item.requestId===message.id)!.state,"accepted");
  const raw=`AH-DONE ${message.id} Poke\nrequest_id: ${message.id}\nreal reply\nAH-END`,at=new Date().toISOString();
  writeTeamJson(dir,"messenger-replies-Poke.json",{enabled:true,replies:[{id:"actual-telegram-reply",body:raw,at,stamp:at}]});
  receiveBusReceipt(dir,message.id,{agent:"Poke",requestId:message.id,providerMessageId:"actual-telegram-reply",target:pokeTelegramWeb,transport:"api-telegram",at,raw});
  const received=collectActivity(dir);assert.equal(received.length,2);assert.equal(received[0].id,accepted[0].id);
  assert.ok(received.every(row=>row.project===session.projectId&&row.directSessionId===session.id));
  assert.equal(received.find(row=>row.direction==="incoming")!.body,raw);
  assert.equal(collectActivity(dir).length,2);
  const finished=activitySnapshot(dir);
  assert.equal(finished.agents.find(agent=>agent.role==="Poke")!.assigned.length,0);
  assert.equal(finished.agents.find(agent=>agent.role==="Poke")!.completedTasks,1);
  assert.equal(finished.running.length,0);
 }finally{assert.ok(dir.startsWith(join(tmpdir(),"autoss-bus-poke-activity-")));rmSync(dir,{recursive:true,force:true});}
});

test("native Cue receipts appear in the shared project journal once with their original raw text",()=>{
 const dir=mkdtempSync(join(tmpdir(),"autoss-native-activity-"));try{
  const session=createBusSession(dir,{id:randomUUID(),projectId:"alpha",title:"Native 협업",participants:["Cue"]});
  const message=enqueueOwnerMessage(dir,session.id,"Cue","승인 시험",randomUUID());claimBusMessage(dir,message.id);
  assert.equal(collectActivity(dir).length,0);
  const raw=`AH-DONE ${message.id} Cue\nrequest_id: ${message.id}\n실제 원문\nAH-END`;
  receiveBusReceipt(dir,message.id,{agent:"Cue",requestId:message.id,providerMessageId:"native-cue-auto:fixture",target:"cue://fixture",transport:"native-desktop",at:new Date().toISOString(),raw});
  const records=collectActivity(dir);assert.equal(records.length,2);
  assert.ok(records.every(r=>r.project===session.projectId&&r.directSessionId===session.id&&r.channel==="Cue Windows · 자동"));
  assert.equal(records.find(r=>r.direction==="incoming")?.body,raw);
  assert.deepEqual(collectActivity(dir),records);
 }finally{rmSync(dir,{recursive:true,force:true});}
});

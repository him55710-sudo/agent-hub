import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeTeamJson } from "../src/lib/team-feed";
import { CUE_EMAIL, TEAM_GMAIL } from "../src/lib/team-channels";
import { validateCueWebhook, queueCueWebhook, queueCueWebhookVerification, controlCueWebhook, cueWebhookPreferred, sendCueWebhook, receiveCueWebhook, cueWebhookJobs, cueWebhookStatus, correlatedCueReply, type CueReply } from "../src/lib/cue-webhook";
import { cueWebhookProjectStep, cueWebhookResult, retryCueWebhook, usesCueWebhookStep } from "../src/lib/project-cue";
import { usesNativeProjectStep } from "../src/lib/project-android";
import { projectServiceNote } from "../src/lib/project-notion";
import { discussionPlan } from "../src/lib/discussion";
import type { ProjectRun, Step } from "../src/lib/project-plan";
import type { callConnectedApp } from "../src/lib/codex-apps";

const id = "11111111-1111-4111-8111-111111111111";
const secrets = {url:"https://api.cue.im/test-only",headerName:"Authorization",headerValue:"Bearer test-only-not-a-real-key"};
const unlock = async () => JSON.stringify(secrets);
function fixture(t: {after: (f:()=>void)=>void}) {
  const root=mkdtempSync(join(tmpdir(),"ah-cue-test-")),dir=join(root,"data");
  t.after(()=>{assert.ok(root.startsWith(join(tmpdir(),"ah-cue-test-")));rmSync(root,{recursive:true,force:true});});
  const config={id:"connection",protectedConfig:"encrypted-test-placeholder",useWebhook:true,paused:false,replyFrom:CUE_EMAIL,createdAt:new Date().toISOString()};
  writeTeamJson(join(root,"connections"),"cue-webhook.json",config);
  const step:Step={id,role:"Cue",work:"review",status:"pending",transport:"cue-webhook"};
  const run:ProjectRun={id:"run",project:"hub",title:"Cue webhook test",brief:"work",context:"",mode:"connected",at:new Date().toISOString(),paused:false,stages:[step]};
  writeTeamJson(dir,"projects.json",[run]);
  const job=queueCueWebhook(dir,id,"actual owner task",{runId:"run",stepId:id,title:run.title,project:"hub"});
  return {root,dir,config,step,run,job};
}
function reply():CueReply {return {requestId:id,messageId:"mail-id",threadId:"thread-id",from:`Lago <${CUE_EMAIL}>`,to:TEAM_GMAIL,subject:`[AUTOSS-CUE] ${id}`,at:new Date(Date.now()+1000).toISOString(),body:`[FROM:Cue]\nAH-DONE ${id} Cue\nrequest_id: ${id}\nactual reviewed deliverable\nAH-END`};}

test("Cue target and header validation reject credential forwarding and non-Cue hosts",()=>{
  assert.deepEqual(validateCueWebhook(secrets),secrets);
  assert.equal(validateCueWebhook({...secrets,url:"https://api.manus.im/test-only"}).url,"https://api.manus.im/test-only");
  for(const url of ["http://cue.im/x","https://127.0.0.1/x","https://cue.im.example.com/x","https://api.manus.im.example.com/x","https://example.com/cue.im","https://user:password@cue.im/x","https://cue.im:444/x"])assert.throws(()=>validateCueWebhook({...secrets,url}));
  for(const headerName of ["Cookie","Host","Content-Length","Authorization\r\nx-bad"])assert.throws(()=>validateCueWebhook({...secrets,headerName}));
  assert.throws(()=>validateCueWebhook({...secrets,headerValue:"Bearer x\r\nX: bad"}));
});

test("observed provider limitations cannot publish secret metadata or imply live verification",t=>{
  const f=fixture(t);
  writeTeamJson(f.dir,"cue-webhook-capabilities.json",{checkedAt:"2026-11-25T18:15:00Z",authentication:"not-exposed",emailDelivery:"interactive-confirmation",url:secrets.url,headerValue:secrets.headerValue});
  const status=cueWebhookStatus(f.dir);
  assert.deepEqual(status.capability,{checkedAt:"2026-11-25T18:15:00Z",authentication:"not-exposed",emailDelivery:"interactive-confirmation"});
  assert.equal(status.verifiedAt,undefined);
  assert.ok(!JSON.stringify(status).includes(secrets.url));
  assert.ok(!JSON.stringify(status).includes(secrets.headerValue));
});

test("HTTP acceptance persists once but cannot complete a project or create a Notion receipt",async t=>{
  const f=fixture(t);let count=0;
  const request=async (_url:unknown,options?:RequestInit)=>{count++;assert.equal(cueWebhookJobs(f.dir)[0].state,"sending");assert.equal(options?.redirect,"error");assert.equal(new Headers(options?.headers).get("Authorization"),secrets.headerValue);assert.equal(JSON.parse(String(options?.body)).request_id,id);return new Response("accepted",{status:200});};
  await sendCueWebhook(f.dir,id,request as typeof fetch,unlock);
  await sendCueWebhook(f.dir,id,request as typeof fetch,unlock);
  assert.equal(count,1);assert.equal(cueWebhookJobs(f.dir)[0].state,"accepted");
  const projected={...f.step,...cueWebhookProjectStep(f.dir,f.run,0)};
  assert.equal(projected.status,"waiting");assert.equal(cueWebhookResult(projected),undefined);assert.equal(projectServiceNote(f.run,projected),undefined);
  assert.ok(!JSON.stringify(cueWebhookStatus(f.dir)).includes(secrets.headerValue));
});

test("an isolated verification needs the real result marker before enabling project routing", async t => {
  const f = fixture(t), checkId = "22222222-2222-4222-8222-222222222222";
  writeTeamJson(join(f.root, "connections"), "cue-webhook.json", { ...f.config, useWebhook: false });
  assert.throws(() => controlCueWebhook(f.dir, "select"), /결과 메일/);
  const check = queueCueWebhookVerification(f.dir, checkId);
  assert.equal(queueCueWebhookVerification(f.dir, "33333333-3333-4333-8333-333333333333").id, checkId);
  assert.equal(check.verification, true);
  let sent = 0;
  const request = (async (_url: unknown, options?: RequestInit) => {
    sent++;
    assert.equal(JSON.parse(String(options?.body)).request_id, checkId);
    return new Response("accepted");
  }) as typeof fetch;
  await sendCueWebhook(f.dir, id, request, unlock);
  await sendCueWebhook(f.dir, checkId, request, unlock);
  await sendCueWebhook(f.dir, checkId, request, unlock);
  assert.equal(sent, 1);
  assert.equal(cueWebhookStatus(f.dir).verification?.state, "accepted");
  assert.equal(cueWebhookStatus(f.dir).verifiedAt, undefined);
  const r = reply();
  const read = (actualResult: string) => (async (name: string) => name === "gmail.search_emails"
    ? { emails: [{ id: r.messageId, thread_id: r.threadId }] }
    : { messages: [{ id: r.messageId, internal_date: String(Date.parse(r.at)), payload: {
      mime_type: "text/plain", headers: [{ name: "from", value: r.from }, { name: "to", value: r.to }, { name: "subject", value: r.subject.replaceAll(id, checkId) }],
      body: { content: r.body.replaceAll(id, checkId).replace("actual reviewed deliverable", actualResult) },
    } }] }) as typeof callConnectedApp;
  await receiveCueWebhook(f.dir, checkId, read("CUE-WEBHOOK-CHECK 27"));
  assert.equal(cueWebhookStatus(f.dir).verification?.state, "accepted");
  assert.throws(() => controlCueWebhook(f.dir, "select"));
  const calls = cueWebhookJobs(f.dir);
  calls.find(job => job.id === checkId)!.nextCheck = 0;
  writeTeamJson(f.dir, "cue-webhook-jobs.json", calls);
  await receiveCueWebhook(f.dir, checkId, read("CUE-WEBHOOK-CHECK 28"));
  assert.equal(cueWebhookStatus(f.dir).verification?.state, "reply");
  assert.equal(cueWebhookPreferred(f.dir), false);
  controlCueWebhook(f.dir, "select");
  assert.equal(cueWebhookPreferred(f.dir), true);
  assert.equal(cueWebhookJobs(f.dir).find(job => job.id === id)?.state, "queued");
});

test("an interrupted send never resends and a correlated real email can recover it",async t=>{
  const f=fixture(t);let sends=0;
  const request=async()=>{sends++;throw Error("network outcome unknown");};
  await sendCueWebhook(f.dir,id,request as typeof fetch,unlock);
  await sendCueWebhook(f.dir,id,request as typeof fetch,unlock);
  assert.equal(sends,1);assert.equal(cueWebhookJobs(f.dir)[0].state,"uncertain");assert.throws(()=>retryCueWebhook({...f.step,cueWebhookJobId:id},f.dir),/불확실/);
  const r=reply();
  const call=(async(name:string)=>name==="gmail.search_emails"?{emails:[{id:r.messageId,thread_id:r.threadId}]}:{messages:[{id:r.messageId,internal_date:String(Date.parse(r.at)),payload:{mime_type:"text/plain",headers:[{name:"from",value:r.from},{name:"to",value:r.to},{name:"subject",value:r.subject}],body:{content:r.body}}}]}) as typeof callConnectedApp;
  await receiveCueWebhook(f.dir,id,call);
  assert.equal(cueWebhookJobs(f.dir)[0].state,"reply");
  const projected={...f.step,...cueWebhookProjectStep(f.dir,f.run,0)};
  assert.equal(projected.status,"done");assert.match(projected.result!,/actual reviewed deliverable/);
  const note=projectServiceNote(f.run,projected)!;assert.match(note.content,/실제 Cue 인증 웹훅/);assert.match(note.content,/thread-id/);assert.ok(!note.content.includes(secrets.url));
  assert.deepEqual(projectServiceNote(f.run,projected),note);
  writeTeamJson(join(f.root,"connections"),"cue-webhook.json",{...f.config,id:"replacement"});
  assert.equal(cueWebhookStatus(f.dir).verifiedAt,undefined);
});

test("a completed-looking mail needs the configured sender, recipient, nonce, time and Cue tag",()=>{
  const job={id,state:"accepted" as const,replyFrom:CUE_EMAIL,sentAt:"2026-11-25T00:00:00Z"},r=reply();
  assert.match(correlatedCueReply(job,r)!,/actual reviewed/);
  for(const value of [{...r,from:TEAM_GMAIL},{...r,to:"other@example.com"},{...r,subject:"other"},{...r,at:"2020-01-01T00:00:00Z"},{...r,body:r.body.replaceAll(id,"someone-else")},{...r,body:r.body.replace("[FROM:Cue]\n","")},{...r,body:`[FROM:Cue]\nReceived request_id: ${id}`},{...r,body:r.body.replace("[FROM:Cue]","[FROM:Pickle]")}])assert.equal(correlatedCueReply(job,value),undefined);
  assert.equal(correlatedCueReply({...job,state:"queued"},r),undefined);
});

test("pause, transport pinning and connection replacement cannot invoke a webhook",async t=>{
  const f=fixture(t);let sends=0;const request=async()=>{sends++;return new Response("ok");};
  writeTeamJson(join(f.root,"connections"),"cue-webhook.json",{...f.config,paused:true});await sendCueWebhook(f.dir,id,request as typeof fetch,unlock);
  writeTeamJson(join(f.root,"connections"),"cue-webhook.json",{...f.config,id:"replacement"});await sendCueWebhook(f.dir,id,request as typeof fetch,unlock);
  assert.equal(sends,0);
  assert.equal(usesCueWebhookStep(f.run,{...f.step,transport:"android"}),false);assert.equal(usesNativeProjectStep(f.run,f.step),false);
  assert.equal(usesNativeProjectStep(f.run,{...f.step,transport:"android"}),true);
  assert.throws(()=>queueCueWebhook(f.dir,id,"different task",f.job.origin),/別|다른/);
});

test("a rejected quota request waits for an explicit new attempt",async t=>{
  const f=fixture(t);await sendCueWebhook(f.dir,id,(async()=>new Response("limited",{status:429})) as typeof fetch,unlock);
  const projected={...f.step,...cueWebhookProjectStep(f.dir,f.run,0)};assert.equal(projected.status,"attention");assert.equal(projected.quota,true);
  retryCueWebhook(projected,f.dir);assert.notEqual(projected.cueWebhookJobId,id);assert.deepEqual(projected.previousCueWebhookJobs,[id]);assert.equal(cueWebhookJobs(f.dir)[0].state,"attention");
});

test("internal Codex planning uses Codex job names while actual service planning retains provider names",()=>{
  const internal=discussionPlan(["Cue","Pickle","Dot"],[],"codex");assert.match(internal[0].work,/Codex · 검수 담당/);assert.match(internal[1].work,/Codex · 조율 담당/);
  assert.match(discussionPlan(["Cue","Pickle"],[])[0].work,/Pickle/);
});

test("a real Cue question is shown for clarification without completing or recording the task",async t=>{
  const f=fixture(t);await sendCueWebhook(f.dir,id,(async()=>new Response("ok")) as typeof fetch,unlock);
  const r=reply();r.body=`[FROM:Cue]\nrequest_id: ${id}\nAUTOSS-ASK | ${id}-1 | hub | 어떤 결과 형식을 원하나요?`;
  const call=(async(name:string)=>name==="gmail.search_emails"?{emails:[{id:r.messageId,thread_id:r.threadId}]}:{messages:[{id:r.messageId,internal_date:String(Date.parse(r.at)),payload:{mime_type:"text/plain",headers:[{name:"from",value:r.from},{name:"to",value:r.to},{name:"subject",value:r.subject}],body:{content:r.body}}}]}) as typeof callConnectedApp;
  await receiveCueWebhook(f.dir,id,call);
  assert.equal(cueWebhookJobs(f.dir)[0].state,"attention");
  const projected={...f.step,...cueWebhookProjectStep(f.dir,f.run,0)};assert.equal(projected.status,"attention");assert.match(projected.nativeReply!,/어떤 결과/);assert.equal(projectServiceNote(f.run,projected),undefined);
  assert.throws(()=>retryCueWebhook(projected,f.dir),/불확실/);
  const completedLooking={...r,body:`[FROM:Cue]\nAH-DONE ${id} Cue\nrequest_id: ${id}\nAUTOSS-ASK | ${id}-1 | hub | 질문\nAH-END`};
  assert.equal(correlatedCueReply({...f.job,state:"accepted",sentAt:new Date().toISOString()},completedLooking),undefined);
});

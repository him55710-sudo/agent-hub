import {test} from "node:test";import assert from "node:assert/strict";
import {projectServiceNote} from "../src/lib/project-notion";
import type {ProjectRun,Step} from "../src/lib/project-plan";
import {INSTINCT_EMAIL,TEAM_GMAIL} from "../src/lib/team-channels";
import {projectMessengerReply} from "../src/lib/project-messenger";
const run={id:"run",title:"실제 연결",brief:"확인",mode:"connected",stages:[]} as unknown as ProjectRun;
function step(role:Step["role"]="Instinct"):Step {
 const from=role==="Poke"?TEAM_GMAIL:INSTINCT_EMAIL;
 return {id:"step-id",role,work:"확인",status:"done",started:"2026-11-24T21:00:00Z",finished:"2026-11-24T21:01:00Z",turnId:"turn",result:"actual result",threadId:"thread-id",replies:[{id:"reply-id",at:"2026-11-24T21:01:00Z",from,sent:role==="Poke",body:`[FROM:${role}]\nAH-DONE step-id ${role}\nactual result\nAH-END`}]};
}
test("only an actual correlated service reply is queued for automatic Notion recording",()=>{
 const s=step(),note=projectServiceNote(run,s)!;
 assert.match(note.content,/실제 Instinct/);assert.match(note.content,/thread-id/);assert.match(note.content,/actual result/);
 assert.deepEqual(projectServiceNote(run,s),note);
 assert.equal(projectServiceNote({...run,mode:"codex"},s),undefined);
 assert.equal(projectServiceNote(run,{...s,androidJobId:"already-native"}),undefined);
 assert.equal(projectServiceNote(run,{...s,result:"오너가 확인한 인계문\nactual result"}),undefined);
 assert.equal(projectServiceNote(run,{...s,replies:[{...s.replies![0],from:"unrelated@example.com"}]}),undefined);
 assert.equal(projectServiceNote(run,{...s,replies:[{...s.replies![0],at:"2026-11-24T20:00:00Z"}]}),undefined);
});
test("Poke's accepted API reply requires the explicit Poke tag on the shared mailbox",()=>{
 const s=step("Poke");assert.match(projectServiceNote(run,s)!.content,/Poke V2 API/);
 assert.equal(projectServiceNote(run,{...s,replies:[{...s.replies![0],body:s.replies![0].body.replace("[FROM:Poke]\n","")}]}),undefined);
});
test("a correlated actual messenger packet completes without waiting for a duplicate email",()=>{
 const s=step("Poke"),reply={id:"telegram-id",at:"2026-11-24T21:01:00Z",body:"AH-DONE step-id Poke\nactual result\nAH-END"};
 const result=projectMessengerReply(s,[reply])!;assert.equal(result.result,s.result);assert.equal(result.messengerReply.channel,"Telegram");
 assert.equal(projectMessengerReply(s,[{...reply,body:reply.body.replace("step-id","someone-else")}]),undefined);
 assert.equal(projectMessengerReply(s,[{...reply,body:"Received step-id"}]),undefined);
 assert.equal(projectMessengerReply(s,[{...reply,at:"2026-11-24T20:00:00Z"}]),undefined);
 assert.equal(projectMessengerReply(s,[{...reply,at:"invalid"}]),undefined);
 const direct={...s,...result,threadId:undefined,replies:undefined};
 const note=projectServiceNote(run,direct)!;assert.match(note.content,/실제 Telegram 수신/);assert.match(note.content,/telegram-id/);assert.ok(!note.content.includes("Gmail 스레드"));
 assert.equal(projectServiceNote(run,{...direct,result:"owner changed this"}),undefined);
});

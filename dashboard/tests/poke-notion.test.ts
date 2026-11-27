import {test} from "node:test";import assert from "node:assert/strict";
import {pokeNotionReply,pokeReplyChannel,pokeNotionResponse,pokeClarification,pokeNotionQuestions,pokeNotionInstructions} from "../src/lib/poke-notion";
import {projectServiceNote} from "../src/lib/project-notion";
import {projectMessengerReply} from "../src/lib/project-messenger";
import type {Step,ProjectRun} from "../src/lib/project-plan";
const id="fd652e99-12b2-4ee9-86a8-deb5504b1601",page="421f4aa1-4014-81ff-bb5c-e9e412bdf442",started="2026-11-24T21:35:00Z",at="2026-11-24T21:36:20Z",edited="2026-11-24T21:36:10Z";
const packet=`\\[FROM:Poke\\]<br />AH-DONE ${id} Poke<br />POKE\\_NOTION\\_C2 request\\_id: ${id}<br />전달받은 자료와 직접 확인한 사실을 구분합니다.<br />AH-END`;
test("Poke's actual Notion serialization yields a complete correlated result",()=>{
 const reply=pokeNotionReply(`<page><content>existing records\n\n${packet}\n</content></page>`,id,page,started,at,edited)!;
 assert.ok(reply.result.includes("POKE_NOTION_C2"));assert.ok(reply.result.includes("request_id: "+id));assert.equal(reply.notionReply.pageEditedAt,edited);
 assert.equal(pokeNotionReply(packet,id.replace("fd65","fd66"),page,started,at,edited),undefined);
 assert.equal(pokeNotionReply(packet.replace("<br />AH-END",""),id,page,started,at,edited),undefined);
 assert.equal(pokeNotionReply(packet.replace("request\\_id:","other:"),id,page,started,at,edited),undefined);
 assert.equal(pokeNotionReply(packet,id,page,"2026-11-24T21:37:00Z",at,edited),undefined);
});
test("quoted examples, stale pages and bare acknowledgements cannot complete a Poke request",()=>{
 assert.equal(pokeNotionReply("```\n"+packet+"\n```",id,page,started,at,edited),undefined);
 const plain=packet.replaceAll("<br />","\n");assert.equal(pokeNotionReply(plain.split("\n").map(line=>"> "+line).join("\n"),id,page,started,at,edited),undefined);
 assert.equal(pokeNotionReply(packet,id,page,started,at,"2026-11-24T21:34:00Z"),undefined);
 assert.equal(pokeNotionReply("Received "+id,id,page,started,at,edited),undefined);
});
test("separate Notion paragraphs preserve a real packet while quoted copies remain excluded",()=>{
 const plain=`[FROM:Poke]\n\nAH-DONE ${id} Poke\n\nrequest_id: ${id}\n\nVOTE: YES\n\nactual independent reason\n\nAH-END`;
 assert.match(pokeNotionReply(plain,id,page,started,at,edited)!.result,/VOTE: YES/);
 assert.equal(pokeNotionReply('```txt\n'+plain+'\n```',id,page,started,at,edited),undefined);
 assert.equal(pokeNotionReply(plain.replace('[FROM:Poke]','[FROM:Cue]'),id,page,started,at,edited),undefined);
 assert.equal(pokeNotionReply(plain.replace('request_id: '+id,'request_id: another'),id,page,started,at,edited),undefined);
});
test("existing email deliveries keep their route while new Poke work selects Notion",()=>{
 assert.equal(pokeReplyChannel({}),"notion");assert.equal(pokeReplyChannel({started}),"mail");assert.equal(pokeReplyChannel({started,pokeReplyChannel:"notion"}),"notion");
});
test("Telegram fallback cannot complete a newer Poke clarification with an old request nonce",()=>{
 const requestId="823d7507-d68a-442a-a11a-5df496032a8a";
 const step={id,role:"Poke",work:"확인",status:"waiting",started,pokeReplyChannel:"notion",pokeRequestId:requestId} as Step;
 const body=`AH-DONE ${id} Poke\nrequest_id: ${id}\nold answer\nAH-END`;
 const reply={id:"telegram-receipt",at,body};
 assert.equal(projectMessengerReply(step,[reply]),undefined);
 assert.ok(projectMessengerReply(step,[{...reply,body:body.replace("request_id: "+id,"request_id: "+requestId)}]));
 assert.equal(projectMessengerReply({...step,pokeReplyChannel:"telegram"},[reply]),undefined);
 assert.ok(projectMessengerReply({...step,pokeReplyChannel:"telegram"},[{...reply,body:body.replace("request_id: "+id,"request_id: "+requestId)}]));
 assert.ok(projectMessengerReply({...step,pokeReplyChannel:"mail"},[reply]));
});
test("Notion receipts preserve the actual document source and exclude owner summaries",()=>{
 const proof=pokeNotionReply(packet,id,page,started,at,edited)!;
 const run={id:"run",title:"Poke 연결",brief:"확인",mode:"connected"} as ProjectRun;
 const step={id,role:"Poke",work:"확인",started,status:"done",pokeReplyChannel:"notion",pokeNotionPageId:page,...proof} as Step;
 const note=projectServiceNote(run,step)!;assert.match(note.content,/Notion 완료 기록/);assert.ok(!note.content.includes("Gmail 스레드"));
 assert.equal(projectServiceNote(run,{...step,result:"오너가 확인한 인계문"}),undefined);
 assert.equal(projectServiceNote(run,{...step,pokeNotionPageId:"other-page"}),undefined);
});
test("actual Poke questions remain scoped and an owner answer uses a fresh request ID",()=>{
 const question=`[FROM:Poke]\nrequest_id: ${id}\nAUTOSS-ASK | ${id}-1 | hub | 어떤 시험 키를 선택하나요?`;
 const response=pokeNotionResponse(question,id,page,started,at,edited,id,"hub")!;assert.ok("question" in response);
 assert.equal(pokeNotionResponse(question,id,page,started,at,edited,id,"another-project"),undefined);
 assert.equal(pokeNotionResponse(question.replace(id+"-1","someone-else-1"),id,page,started,at,edited,id,"hub"),undefined);
 const step={id,role:"Poke",work:"확인",status:"attention",started,pokeDelivery:"accepted",pokeReplyChannel:"notion",pokeNotionPageId:page,notionReply:response.notionReply} as Step;
 const run={id:"run",title:"실제 질문",project:"hub",mode:"connected",stages:[step]} as ProjectRun;
 const before=pokeNotionQuestions([run]);assert.equal(before[0].question,"어떤 시험 키를 선택하나요?");assert.equal(before[0].closed,false);
 const changed={...step,...pokeClarification(step,"BLUE 선택","hub")};assert.notEqual(changed.pokeRequestId,id);assert.equal(changed.pokeDelivery,undefined);assert.equal(changed.status,"pending");
 assert.equal(pokeNotionQuestions([{...run,stages:[changed]}])[0].closed,true);
 assert.equal(pokeNotionResponse(question,id,page,started,at,edited,changed.pokeRequestId,"hub"),undefined);
 const completion=`[FROM:Poke]\nAH-DONE ${id} Poke\nrequest_id: ${changed.pokeRequestId}\nBLUE 결과\nAH-END`;
 assert.equal(pokeNotionReply(completion,id,page,started,at,edited,changed.pokeRequestId)?.result.includes("BLUE 결과"),true);
 assert.throws(()=>pokeClarification({...step,status:"waiting"},"BLUE","hub"),/실제 Poke/);
 assert.match(pokeNotionInstructions(changed,"hub",page).join("\n"),new RegExp(changed.pokeRequestId!));
});

import assert from "node:assert/strict";
import { test } from "node:test";
import { liveNoteBatch } from "../src/lib/live-notion";
import type { LiveRoom } from "../src/lib/live-types";

function room(): LiveRoom {
  return {id:"room",title:"실제 개발",workspace:"C:/work",createdAt:"now",paused:false,sessions:[],messages:[
    {id:"owner",at:"now",from:"오너",to:"Dot",kind:"message",body:"파일을 검사하세요."},
    {id:"command",at:"now",from:"Dot",to:"오너",kind:"activity",body:"raw command output"},
    {id:"result",at:"now",from:"Dot",to:"오너",kind:"answer",body:"검사 완료: exit 0"},
  ]};
}
test("Notion batch identifies the actual executor and excludes command dumps",()=>{
  const r=room(), batch=liveNoteBatch(r)!;
  assert.match(batch.content,/실행 주체: 현재 PC의 Codex/);
  assert.ok(batch.content.includes("검사 완료: exit 0"));
  assert.match(batch.content,/오너 → Codex · 개발 담당/);
  assert.match(batch.content,/Codex · 개발 담당 → 오너/);
  assert.ok(!batch.content.includes("### Dot"));
  assert.ok(!batch.content.includes("raw command output"));
  assert.equal(batch.marker,"CODEX-LOG room:result");
  r.notion={state:"synced",detail:"saved",lastMessageId:batch.lastMessageId};
  assert.equal(liveNoteBatch(r),undefined);
  r.messages.push({id:"next",at:"later",from:"Pickle",to:"Dot",kind:"answer",body:"독립 검사 완료"});
  const next=liveNoteBatch(r)!;
  assert.ok(next.content.includes("독립 검사 완료"));
  assert.match(next.content,/Codex · 검수 담당 → Codex · 개발 담당/);
  assert.ok(!next.content.includes("검사 완료: exit 0"));
});
test("large batches advance in order and mark a long-message excerpt",()=>{
  const r=room();
  r.messages[0].body="x".repeat(19000);
  const first=liveNoteBatch(r)!;
  assert.match(first.content,/긴 메시지의 앞부분/);
  r.notion={state:"synced",detail:"saved",lastMessageId:first.lastMessageId};
  assert.ok(liveNoteBatch(r)!.content.includes("검사 완료: exit 0"));
});

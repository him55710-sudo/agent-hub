import test from "node:test";
import assert from "node:assert/strict";
import { compareNotionRecord, activityReplyProof, compareCouncilResultSummary, containsNotionReviewDraft } from "../src/lib/kirio-notion-proof";
import type { ActivityEntry } from "../src/lib/agent-activity";
import type { ProjectRun, Step } from "../src/lib/project-plan";

test("summary verification accepts a Notion inline mention only for the same page link", () => {
  const id = "abcdef0123456789abcdef0123456789";
  const marker = "KIRIO-COMPLETE final";
  const choice = "Instinct · YES\n검증 근거 https://www.notion.so/" + id;
  const rendered = "## Kirio · 최종 산출물\n\nInstinct · YES<br />검증 근거 " +
    '<mention url="https://app.notion.com/p/' + id + '">AUTOSS 원문</mention>\n\n' + marker;
  assert.equal(compareCouncilResultSummary(rendered, marker, [choice]), true);
  assert.equal(compareCouncilResultSummary(rendered.replace(id, "0".repeat(32)), marker, [choice]), false);
  assert.equal(compareCouncilResultSummary(rendered.replace("YES", "NO"), marker, [choice]), false);
  assert.equal(compareCouncilResultSummary(rendered + "\n" + marker, marker, [choice]), false);
});

test("summary verification preserves the target of an automatically linked draft source", () => {
  const marker = "KIRIO-COMPLETE final";
  const url = "https://example.org/contest/rules";
  const draft = "Hub · 공모전 공식 요건\n" + url + "\n외부 접수 전 확인";
  const rendered = "## Kirio · 최종 산출물\n\nHub · 공모전 공식 요건<br />" +
    "[" + url + "](" + url + ")<br />외부 접수 전 확인\n\n" + marker;
  assert.equal(compareCouncilResultSummary(rendered, marker, [draft]), true);
  assert.equal(compareCouncilResultSummary(rendered.replace("](" + url + ")", "](https://example.org/other)"), marker, [draft]), false);
});

test("shared evidence accepts an exact archived original only for its authenticated project, author and step",()=>{
 const step={id:"step",role:"Dot",result:"request_id: step\nVOTE: NO"} as Step,run={id:"project"} as ProjectRun;
 const row={id:"record",runId:run.id,stepId:step.id,role:step.role,direction:"incoming",reference:false,body:"[FROM:Dot]\nAH-DONE step Dot\n"+step.result+"\nAH-END"} as ActivityEntry;
 const page="원문 시작 AUTOSS-BODY-V2 record\n```text\n"+row.body+"\n```\nAUTOSS-ACTIVITY-V2 record";
 assert.equal(activityReplyProof(page,run,step,step.result!,[row])?.id,row.id);
 assert.equal(activityReplyProof(page.replace("VOTE: NO","VOTE: YES"),run,step,step.result!,[row]),undefined);
 for(const patch of [{runId:"another"},{role:"Cue"},{stepId:"another"},{direction:"outgoing"},{reference:true}])
   assert.equal(activityReplyProof(page,run,step,step.result!,[{...row,...patch} as ActivityEntry]),undefined);
 assert.equal(activityReplyProof(page+"\n"+page,run,step,step.result!,[row]),undefined);
});
test("Notion evidence requires a unique marker and the matching full reply at that marker", () => {
  const mark = "ANDROID-REPLY sample:123",
    body = "Result [A]\nsecond line";
  const note = "## 실제 Cue 앱 · 요청과 응답\n\n요청 ID: sample\n\n### 실제 앱 답변\n\nResult \\[A\\]<br />second line\n\n" + mark;
  assert.equal(compareNotionRecord(note, mark, body), true);
  assert.equal(compareNotionRecord(note+"\n\n## Kirio · 근거 검토\n\n인용 "+mark,mark,body),true);
  assert.equal(compareNotionRecord(note+"\n\n"+note,mark,body),false);
  assert.equal(compareNotionRecord(note + "\n" + mark, mark, body), false);
  assert.equal(
    compareNotionRecord(note.replace("second line", "wrong line"), mark, body),
    false,
  );
  assert.equal(compareNotionRecord(body + "\n" + mark, mark, body), false);
});

test("a named Notion review draft can cite an open request without representing a completed reply", () => {
  const heading = "## 추가 근거 검토 · 2026-11-28 09:18 KST";
  const id = "0861f671-c828-4fb9-8c7d-6d00d12d458c";
  const text = `${heading}\n\nrequest\\_id · ${id}\n\nVERIFIED:\n- 원본 확인\n\nARTIFACT: 보조 검토\n\nRISK: 원자료 미확인`;
  assert.equal(containsNotionReviewDraft(text,id),true);
  assert.equal(containsNotionReviewDraft(text,"another"),false);
  assert.equal(containsNotionReviewDraft(text.replace("ARTIFACT:","## 다른 회차\nARTIFACT:"),id),false);
  assert.equal(containsNotionReviewDraft("```text\n"+text+"\n```",id),false);
  assert.equal(containsNotionReviewDraft(text+"\n\n"+text,id),false);
  assert.equal(containsNotionReviewDraft(text.replace("VERIFIED:","주석 VERIFIED:"),id),false);
  assert.equal(containsNotionReviewDraft(text.replace("- 원본 확인",""),id),false);
});

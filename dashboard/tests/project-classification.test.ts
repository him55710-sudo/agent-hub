import test from "node:test";
import assert from "node:assert/strict";
import { createProjectClassifier,inferProject } from "../src/lib/project-classification";
import { gatewaySignature, validGatewaySignature } from "../src/lib/gateway-auth";
import { randomUUID } from "node:crypto";
import {mkdtempSync,writeFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {readRuns} from "../src/lib/project-store";
const projects=[
  {id:"hub",title:"Agent Hub 운영"},
  {id:"hybrid",title:"BuildHybridAI",match:"BuildHybridAI"},
  {id:"heads-up",title:"Heads Up · Even Realities"},
  {id:"reddit",title:"Reddit · Section Shift"},
  {id:"custom",title:"브랜드 출시 캠페인"},
];
test("classification resolves a distinctive project and leaves competing matches unresolved",()=>{
  assert.equal(inferProject("BuildHybridAI의 최종 발표 자료를 만들어줘",projects),"hybrid");
  assert.equal(inferProject("Even Realities 시연 결과",projects),"heads-up");
  assert.equal(inferProject("브랜드 출시 캠페인 제작물 정리",projects),"custom");
  assert.equal(inferProject("두 후보 BuildHybridAI와 Even Realities를 비교",projects),undefined);
  assert.equal(inferProject("일정 정리하고 메일 보내기",projects),undefined);
  assert.equal(inferProject("[PROJECT:reddit] 명시적으로 지정한 작업",projects),"reddit");
});
test("generic handoff language never becomes Codegeist, while a unique short name resolves Nitto",()=>{
  const candidates=[...projects,{id:'codegeist',title:'Atlassian Codegeist 2026 — Handoff Proof'},{id:'nitto',title:'제2회 Nitto Open Innovation Challenge 2026'},{id:'input',title:'Owner input queue'},{id:'time',title:'Time Sup — Future Health Digital Innovation Challenge'}];
  assert.equal(inferProject('Read actual service receipts for this owner-authorized internal handoff check. Use the existing completion channel.',candidates),undefined);
  assert.equal(inferProject('[AH-DONE][Nitto] 쿨스킨 수정본 독립 검수 회신',candidates),'nitto');
  assert.equal(inferProject('Codegeist 준비 결과',candidates),'codegeist');
  assert.equal(inferProject('Nitto와 Codegeist 비교',candidates),undefined);
});

test("batch classification counts distinctive words per candidate and preserves explicit and ambiguous matches",()=>{
 const candidates=[{id:"orion",title:"Orion Orion"},{id:"vega",title:"Vega Papers"},
   {id:"apollo",title:"Shared Apollo"},{id:"artemis",title:"Shared Artemis"}];
 const classify=createProjectClassifier(candidates);
 assert.equal(classify("Orion summary"),"orion");
 assert.equal(classify("Shared summary"),undefined);
 assert.equal(classify("Orion and Vega"),undefined);
 assert.equal(classify("[PROJECT:apollo] Artemis summary"),"apollo");
 assert.equal(classify("[PROJECT:apollo] [PROJECT:artemis]"),undefined);
 assert.equal(classify("Orionx report"),undefined);
});

test("a batch uses its own snapshot while the next read sees renamed and newly ambiguous candidates",()=>{
 const candidates=[{id:"alpha",title:"Orion Design"}];
 const classify=createProjectClassifier(candidates);
 candidates[0].title="Vega Design";
 assert.equal(classify("Orion"),"alpha");
 assert.equal(inferProject("Orion",candidates),undefined);
 assert.equal(inferProject("Vega",candidates),"alpha");
 candidates.push({id:"beta",title:"Vega Work"});
 assert.equal(inferProject("Vega",candidates),undefined);
 assert.equal(inferProject("#folder/beta Vega",candidates),"beta");
});
test("gateway rejects changed payloads and expired signatures",()=>{
  const key="ab".repeat(32),time=String(Date.now()),nonce=randomUUID(),body=Buffer.from('{"path":"/api/projects"}');
  const signature=gatewaySignature(key,time,nonce,body);
  assert.equal(validGatewaySignature(key,time,nonce,signature,body),true);
  assert.equal(validGatewaySignature(key,time,nonce,signature,Buffer.from('{"path":"/api/approvals"}')),false);
  assert.equal(validGatewaySignature(key,time,nonce,signature,body,Number(time)+61000),false);
});
test("corrected classification re-evaluates saved automatic assignments and preserves manual choices",()=>{
  const dir=mkdtempSync(join(tmpdir(),'autoss-classification-'));
  try {
    writeFileSync(join(dir,'project-folders.json'),JSON.stringify([{id:'codegeist',title:'Atlassian Codegeist 2026 — Handoff Proof'}]));
    const saved={id:'prior',project:'codegeist',originalProject:'hub',projectAssignment:'automatic',brief:'Internal handoff check of actual service receipts',stages:[{status:'done'}]};
    writeFileSync(join(dir,'projects.json'),JSON.stringify([saved,{...saved,id:'manual',projectAssignment:'manual'}]));
    const runs=readRuns(dir);
    assert.equal(runs[0].project,'hub');
    assert.equal(runs[1].project,'codegeist');
  } finally {rmSync(dir,{recursive:true,force:true});}
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import {
  interruptFor,
  contextMaySend,
  contextMayUseAndroid,
  ContextSendDeferred,
  releaseCompletedContexts,
  saveTurnContext,
} from "../src/lib/execution-context";
import { contextCheckpointSummaries } from "../src/lib/context-checkpoint-store";
import { writeTeamJson } from "../src/lib/team-feed";
import { readRuns } from "../src/lib/project-store";
import {
  activeSteps,
  type ProjectRun,
  type Step,
} from "../src/lib/project-plan";
import {
  activitySnapshot,
  collectActivity,
  activityRecordMatches,
  type ActivityEntry,
} from "../src/lib/agent-activity";
import { nativeContextParts } from "../src/lib/project-android";
import { readableAndroidText } from "../src/lib/android-bridge";
import { egoScript } from "../src/lib/ego-script";
import { Script } from "node:vm";
import { openMeeting } from "../src/lib/kirio";

const make = (brief: string): ProjectRun => ({
  id: randomUUID(),
  project: "hub",
  title: brief,
  brief,
  context: brief,
  mode: "connected",
  at: new Date().toISOString(),
  paused: false,
  stages: [
    {
      id: randomUUID(),
      role: "Cue",
      work: brief,
      status: "waiting",
      androidJobId: randomUUID(),
      nativeReply: "받은 실제 회신 보존",
    },
  ],
});

test("Android yields an obsolete council round and only accepts the current job or its recorded parts",t=>{
 const dir=mkdtempSync(join(tmpdir(),"android-round-scope-"));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const run=make("프로젝트 회차");
 run.stages=[];
 run.council={track:"contest",state:"active",rounds:[],continuous:false,allowCode:false,production:true};
 openMeeting(run,"finalVote","검수 원문",1);
 const step=run.stages.find(s=>s.role==="Cue")!;
 step.androidJobId=randomUUID();
 step.androidContextIds=[randomUUID()];
 const save=()=>writeTeamJson(dir,"projects.json",[run]);
 save();
 assert.equal(contextMayUseAndroid(dir,run.id,step.androidJobId),true);
 assert.equal(contextMayUseAndroid(dir,run.id,step.androidContextIds![0]),true);
 assert.equal(contextMayUseAndroid(dir,run.id,randomUUID()),false);
 run.council.state="hold";
 save();
 assert.equal(contextMayUseAndroid(dir,run.id,step.id),false);
 assert.equal(contextMaySend(dir,run.id,step.id),true);
 openMeeting(run,"finalVote","새 판본",2);
 save();
 const replacement=run.stages.findLast(s=>s.role==="Cue")!;
 assert.equal(contextMayUseAndroid(dir,run.id,step.id),false);
 assert.equal(contextMayUseAndroid(dir,run.id,replacement.id),true);
 assert.equal(contextMayUseAndroid(dir),true);
});
test("resuming one contest preserves other contests for per-role scheduling", t => {
  const dir=mkdtempSync(join(tmpdir(),"autoss-contest-context-"));t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const first=make("첫 공모"),next=make("다음 공모"),personal=make("개인 요청");
  first.contest={kind:"entry",key:first.id};next.contest={kind:"entry",key:next.id};
  interruptFor(dir,[first,next],next);assert.equal(first.suspension,undefined);
  interruptFor(dir,[first,next,personal],personal);assert.equal((first as ProjectRun).suspension?.by,personal.id);assert.equal(next.suspension?.by,personal.id);
});

test("a new topic in the same chat stops queued older requests and returns to their original IDs", () => {
  const dir = mkdtempSync(join(tmpdir(), "autoss-topic-"));
  try {
    const run = make("이전 업무"),
      original = run.stages[0];
    original.turnId = "original";
    saveTurnContext(dir, run, "new-topic");
    const next: Step = {
      ...original,
      id: randomUUID(),
      turnId: "new-topic",
      work: "새 질문",
      status: "pending",
    };
    run.stages.push(next);
    writeTeamJson(dir, "projects.json", [run]);
    assert.deepEqual(
      activeSteps(run).map((s) => s.id),
      [next.id],
    );
    assert.equal(contextMaySend(dir, run.id, original.id), false);
    assert.equal(contextMaySend(dir, run.id, next.id), true);
    next.status = "done";
    writeTeamJson(dir, "projects.json", [run]);
    releaseCompletedContexts(dir);
    const restored = readRuns(dir)[0];
    assert.deepEqual(
      activeSteps(restored).map((s) => s.id),
      [original.id],
    );
    assert.equal(restored.stages[0].nativeReply, "받은 실제 회신 보존");
    assert.ok(contextCheckpointSummaries(dir)[0].resumedAt);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
test("different personal agent conversations proceed independently and repair old cross-agent suspensions",()=>{
  const dir=mkdtempSync(join(tmpdir(),"autoss-context-"));
  try{
    const cue=make("Cue request"),poke=make("Poke request");
    cue.contextKind="personal";poke.contextKind="personal";poke.stages[0].role="Poke";
    interruptFor(dir,[cue],poke);assert.equal(cue.suspension,undefined);
    cue.suspension={by:poke.id,at:new Date().toISOString(),checkpointId:"legacy"};
    writeTeamJson(dir,"projects.json",[cue,poke]);releaseCompletedContexts(dir);
    assert.equal(readRuns(dir)[0].suspension,undefined);
    assert.equal(contextMaySend(dir,cue.id,cue.stages[0].id),true);
    assert.equal(contextMaySend(dir,poke.id,poke.stages[0].id),true);
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test("nested personal interruptions retain exact requests and resume in reverse order after restart", () => {
  const dir = mkdtempSync(join(tmpdir(), "autoss-context-"));
  try {
    const a = make("원래 프로젝트"),
      b = make("개인 질문"),
      c = make("긴급 질문");
    const before = structuredClone(a.stages);
    interruptFor(dir, [a], b);
    assert.deepEqual(activeSteps(a), []);
    interruptFor(dir, [a, b], c);
    writeTeamJson(dir, "projects.json", [a, b, c]);
    assert.equal(contextMaySend(dir, a.id), false);
    assert.equal(contextMaySend(dir, b.id), false);
    assert.equal(contextMaySend(dir, c.id), true);
    c.stages[0].status = "done";
    writeTeamJson(dir, "projects.json", [a, b, c]);
    releaseCompletedContexts(dir);
    let runs = readRuns(dir);
    assert.equal(contextMaySend(dir, b.id), true);
    assert.equal(contextMaySend(dir, a.id), false);
    runs.find((r) => r.id === b.id)!.stages[0].status = "done";
    writeTeamJson(dir, "projects.json", runs);
    releaseCompletedContexts(dir);
    runs = readRuns(dir);
    assert.equal(contextMaySend(dir, a.id), true);
    assert.deepEqual(runs.find((r) => r.id === a.id)!.stages, before);
    assert.equal(
      contextCheckpointSummaries(dir).filter((point) => point.resumedAt).length,
      2,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
test("old and new checkpoints both resume with their snapshots preserved", t => {
  const dir = mkdtempSync(join(tmpdir(), "autoss-checkpoint-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const legacyRun = make("예전 작업");
  const newRun = make("새 작업");
  legacyRun.stages[0].turnId = "old-turn";
  const original = structuredClone(newRun);
  const legacyPath = join(dir, "context-checkpoints.json");
  writeTeamJson(dir, "context-checkpoints.json", [{
    id: "a1b2c3", at: legacyRun.at, reason: "예전 대화 저장", run: legacyRun, interruptedByTurn: "old-turn",
  }]);
  const legacyBytes = readFileSync(legacyPath);
  saveTurnContext(dir, newRun, "new-turn");
  const created = contextCheckpointSummaries(dir).find(point => point.runId === newRun.id)!;
  const snapshotPath = join(dir, "context-checkpoints", created.id + ".json");
  const snapshotBytes = readFileSync(snapshotPath);
  assert.deepEqual(JSON.parse(snapshotBytes.toString()).run, original);

  legacyRun.stages[0].status = "done";
  const newStep = { ...newRun.stages[0], id: randomUUID(), turnId: "new-turn", status: "done" } as const;
  newRun.stages.push(newStep);
  writeTeamJson(dir, "projects.json", [legacyRun, newRun]);
  releaseCompletedContexts(dir);
  releaseCompletedContexts(dir);

  const history = contextCheckpointSummaries(dir);
  assert.deepEqual(history.map(point => point.id), ["a1b2c3", created.id]);
  assert.ok(history.every(point => point.resumedAt));
  const runs = readRuns(dir);
  assert.deepEqual(runs.map(run => run.resumeFrom?.checkpointId), history.map(point => point.id));
  assert.ok(runs.every(run => run.events?.length === 1));
  assert.deepEqual(readFileSync(legacyPath), legacyBytes);
  assert.deepEqual(readFileSync(snapshotPath), snapshotBytes);
});
test("a pre-send deferral saved during a context switch resumes the same request after the new chat ends", () => {
  const dir = mkdtempSync(join(tmpdir(), "autoss-deferred-send-"));
  try {
    const project = make("프로젝트"), personal = make("개인 질문");
    const request = project.stages[0];
    const unrelated: Step = {
      ...request, id: randomUUID(), role: "Vooy", status: "attention",
      detail: "앱 초안이 변경됐습니다. 원문을 확인하세요.",
    };
    project.stages.push(unrelated);
    interruptFor(dir, [project], personal);
    Object.assign(request, {
      status: "attention", detail: new ContextSendDeferred().message, nextCheck: 9999999999999,
    });
    writeTeamJson(dir, "projects.json", [project, personal]);
    releaseCompletedContexts(dir);
    assert.equal(readRuns(dir)[0].stages[0].status, "attention");
    assert.equal(contextMaySend(dir, project.id, request.id), false);

    personal.stages[0].status = "done";
    writeTeamJson(dir, "projects.json", [project, personal]);
    releaseCompletedContexts(dir);
    const resumed = readRuns(dir)[0];
    assert.equal(contextMaySend(dir, resumed.id, request.id), true);
    assert.deepEqual(resumed.stages[0], { ...request, status: "waiting", nextCheck: 0 });
    assert.deepEqual(resumed.stages[1], unrelated);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
test("activity preserves original replies and later corrections without counting reference acknowledgements as work", () => {
  const dir = mkdtempSync(join(tmpdir(), "autoss-activity-"));
  try {
    const at = new Date().toISOString();
    const id = randomUUID();
    const job = {
      id,
      role: "Cue",
      body: "실제 요청",
      wireText: "실제 원문",
      state: "reply",
      at,
      replyAt: at,
      reply: "처음 답변",
    };
    writeTeamJson(dir, "android-jobs.json", [
      job,
      {
        ...job,
        id: randomUUID(),
        body: "참고 자료 1",
        reply: "AH-CONTEXT-OK reference",
      },
    ]);
    assert.equal(
      activitySnapshot(dir).agents.find((a) => a.role === "Cue")!.replies,
      1,
    );
    writeTeamJson(dir, "android-jobs.json", [
      { ...job, reply: "정정 답변" },
      {
        ...job,
        id: "second",
        body: "참고 자료 1",
        reply: "AH-CONTEXT-OK reference",
      },
    ]);
    const records = collectActivity(dir);
    assert.equal(records.filter((row) => row.body === "처음 답변").length, 1);
    assert.equal(records.filter((row) => row.body === "정정 답변").length, 1);
    const count = records.length;
    assert.equal(collectActivity(dir).length, count);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
test("Notion archive proof needs the whole actual body exactly once", () => {
  const row = {
    id: "fixture",
    body: "첫 줄\n가상 사례 [1]과 실제 근거",
  } as ActivityEntry;
  const fence = String.fromCharCode(96).repeat(3);
  const page =
    "원문 시작 AUTOSS-BODY-V2 fixture\n\n" +
    fence +
    "text\n" +
    row.body +
    "\n" +
    fence +
    "\n\nAUTOSS-ACTIVITY-V2 fixture";
  assert.equal(activityRecordMatches(page, row), true);
  const quoted = fence + "`text\n" + page + "\n" + fence + "`";
  assert.equal(activityRecordMatches(quoted, row), false);
  assert.equal(activityRecordMatches(quoted + "\n\n" + page + "\n\nCue · 서비스 원문 일치 · AUTOSS-ACTIVITY-V2 fixture", row), true);
  assert.equal(
    activityRecordMatches(page.replace("실제 근거", "missing"), row),
    false,
  );
  assert.equal(
    activityRecordMatches(page + "\nAUTOSS-ACTIVITY-V2 fixture", row),
    false,
  );
  const address = { ...row, body: "수신자 agent@example.com" };
  const linked =
    "원문 시작 AUTOSS-BODY-V2 fixture\n" +
    fence +
    "text\n수신자 agent@example.com\n" +
    fence +
    "\nAUTOSS-ACTIVITY-V2 fixture";
  assert.equal(activityRecordMatches(linked, address), true);
  assert.equal(
    activityRecordMatches(
      linked.replace("수신자 agent@example.com", "수신자 someone@example.com"),
      address,
    ),
    false,
  );
});
test("human-readable native requests preserve all Unicode reference text and the existing completion identifiers", () => {
  const body = "한국어 😊 '인용' · 참고 근거\n".repeat(400),
    id = randomUUID();
  const parts = nativeContextParts(id, body, 3000, true);
  assert.ok(parts.length > 1);
  assert.equal(
    parts.map((p) => p.body.split("\n\n").slice(1).join("\n\n")).join(""),
    body,
  );
  for (const part of parts) {
    assert.ok(readableAndroidText(part.id, part.body).length <= 3000);
    assert.match(part.body, /^참고 자료 /);
    assert.doesNotMatch(
      readableAndroidText(part.id, part.body),
      /Decode this JSON|Context part /,
    );
  }
  new Script(
    "(async()=>{" +
      egoScript(
        {
          spaceId: 1,
          action: "preview",
          role: "Dot",
          bindings: {
            Dot: { url: "https://chatgpt.com/dots/fixture", recipient: "Dot" },
          },
          screenshotPath: "C:/tmp/fixture.png",
        },
        "",
      ) +
      "})()",
  );
});

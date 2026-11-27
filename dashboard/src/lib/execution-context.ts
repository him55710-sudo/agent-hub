import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { readLocalJson } from "./local-json";
import { join } from "node:path";
import { readRuns, runsFile } from "./project-store";
import { writeTeamJson } from "./team-feed";
import type { ProjectRun } from "./project-plan";

export const contextSendDeferredMessage =
  "대화 전환으로 다음 발송이 보관됐습니다. 원래 프로젝트에 복귀하면 이어집니다.";

export class ContextSendDeferred extends Error {
  constructor() {
    super(contextSendDeferredMessage);
    this.name = "ContextSendDeferred";
  }
}

export type ContextCheckpoint = {
  id: string;
  at: string;
  reason: string;
  resumedAt?: string;
  interruptedByTurn?: string;
  run: ProjectRun;
};
export function contextCheckpoints(dir: string): ContextCheckpoint[] {
  try {
    return readLocalJson<ContextCheckpoint[]>(join(dir,"context-checkpoints.json"),[]);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

type PendingTurn = { checkpointId: string; runId: string; turnId: string };
const pendingTurnIndexes = new Map<string, { stamp: string; turns: PendingTurn[] }>();

function pendingTurns(dir: string) {
  let stamp: string;
  try {
    const stat = statSync(join(dir,"context-checkpoints.json"), { bigint: true });
    stamp = [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(":");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    pendingTurnIndexes.delete(dir);
    return [];
  }
  const existing = pendingTurnIndexes.get(dir);
  if (existing?.stamp === stamp) return existing.turns;

  const turns = contextCheckpoints(dir).flatMap(saved => saved.interruptedByTurn && !saved.resumedAt
    ? [{ checkpointId: saved.id, runId: saved.run.id, turnId: saved.interruptedByTurn }] : []);
  pendingTurnIndexes.set(dir, { stamp, turns });
  return turns;
}
function checkpoint(dir: string, run: ProjectRun, reason: string) {
  const at = new Date().toISOString();
  const id = createHash("sha256")
    .update(JSON.stringify([run.id, at, reason]))
    .digest("hex")
    .slice(0, 24);
  const records = contextCheckpoints(dir);
  records.push({ id, at, reason, run: structuredClone(run) });
  writeTeamJson(dir, "context-checkpoints.json", records);
  return id;
}
export function pauseContext(dir: string, run: ProjectRun) {
  if (run.paused) return;
  checkpoint(dir, run, "사용자가 자동 발송 일시정지");
  run.pausedAt = new Date().toISOString();
}
export function resumePausedClock(run: ProjectRun) {
  if (!run.pausedAt) return;
  const round = run.council?.rounds.at(-1);
  if (round && !round.closed && !run.suspension)
    round.deadline += Date.now() - Date.parse(run.pausedAt);
  delete run.pausedAt;
}
function independentPersonalChats(a:ProjectRun,b:ProjectRun){
  return a.contextKind==="personal"&&b.contextKind==="personal"&&
    !a.stages.some(step=>b.stages.some(other=>other.role===step.role));
}
export function interruptFor(
  dir: string,
  runs: ProjectRun[],
  next: ProjectRun,
) {
  for (const run of runs) {
    if (
      run.id === next.id ||
      // Contest roles share the per-role scheduler; resuming one must not
      // suspend every other contest and prevent spare agents from working.
      (run.contest && next.contest) ||
      independentPersonalChats(run,next) ||
      run.mode !== "connected" ||
      run.paused ||
      run.suspension ||
      run.stages.every((step) => step.status === "done") ||
      (run.council && run.council.state !== "active")
    )
      continue;
    const at = new Date().toISOString();
    const saved = checkpoint(dir, run, "다른 대화로 전환 · " + next.brief);
    run.suspension = { by: next.id, at, checkpointId: saved };
    (run.events ??= []).push({
      at,
      text: "Hub가 다음 발송 중지 · 다른 대화 종료 후 복귀 · " + next.id,
    });
  }
}
export function releaseCompletedContexts(dir: string) {
  const runs = readRuns(dir);
  const byId = new Map(runs.map(run => [run.id, run]));
  let changed = false;
  const completed = new Map<string, ProjectRun>();
  for (const turn of pendingTurns(dir)) {
    const run = byId.get(turn.runId);
    if (run && !run.paused && !run.suspension && !run.stages.some(step => step.turnId === turn.turnId && step.status !== "done")) {
      completed.set(turn.checkpointId, run);
    }
  }
  if (completed.size) {
    const checkpoints = contextCheckpoints(dir);
    for (const saved of checkpoints) {
      const run = completed.get(saved.id);
      if (!run || !saved.interruptedByTurn || saved.resumedAt) continue;
      saved.resumedAt = new Date().toISOString();
      run.resumeFrom = { checkpointId: saved.id, at: saved.resumedAt };
      (run.events ??= []).push({
        at: saved.resumedAt,
        text: "같은 대화의 이전 주제로 복귀 · 기존 요청과 실제 회신 유지",
      });
      changed = true;
    }
    if (changed) writeTeamJson(dir, "context-checkpoints.json", checkpoints);
  }
  for (const run of runs) {
    if (!run.suspension) continue;
    const blocker = byId.get(run.suspension.by);
    const finished =
      blocker &&
      !blocker.paused &&
      !blocker.suspension &&
      (blocker.council
        ? ["complete", "hold"].includes(blocker.council.state)
        : blocker.stages.every((s) => s.status === "done"));
    if (!finished && !(blocker&&!run.paused&&independentPersonalChats(run,blocker))) continue;
    resumeContext(dir, run);
    changed = true;
  }
  for (const run of runs) {
    if (run.paused || run.suspension) continue;
    for (const step of run.stages) {
      // Older releases treated this pre-send deferral as a failure.
      if (step.status !== "attention" || step.detail !== contextSendDeferredMessage) continue;
      step.status = "waiting";
      step.nextCheck = 0;
      changed = true;
    }
  }
  if (changed) writeTeamJson(dir, runsFile, runs);
}
export function resumeContext(dir: string, run: ProjectRun) {
  const suspended = run.suspension;
  if (!suspended) return;
  const elapsed = Date.now() - Date.parse(suspended.at);
  const round = run.council?.rounds.at(-1);
  if (round && !round.closed) round.deadline += elapsed;
  if (run.pausedAt) run.pausedAt = new Date().toISOString();
  const records = contextCheckpoints(dir);
  const saved = records.find((record) => record.id === suspended.checkpointId);
  if (saved) {
    saved.resumedAt = new Date().toISOString();
    writeTeamJson(dir, "context-checkpoints.json", records);
  }
  run.resumeFrom = {
    checkpointId: suspended.checkpointId,
    at: new Date().toISOString(),
  };
  delete run.suspension;
  (run.events ??= []).push({
    at: new Date().toISOString(),
    text: "Hub가 저장한 작업 위치로 복귀 · 기존 요청 번호와 실제 회신 유지",
  });
}
export function saveTurnContext(dir: string, run: ProjectRun, turnId: string) {
  const id = checkpoint(dir, run, "같은 대화의 새 주제 · " + turnId);
  const saved = contextCheckpoints(dir);
  saved.find((item) => item.id === id)!.interruptedByTurn = turnId;
  writeTeamJson(dir, "context-checkpoints.json", saved);
  run.turnStack = [
    turnId,
    ...(
      run.turnStack || [
        ...new Set(
          run.stages
            .map((step) => step.turnId)
            .filter((id): id is string => !!id),
        ),
      ]
    ).filter((id) => id !== turnId),
  ];
}
export function contextMaySend(dir: string, runId?: string, stepId?: string) {
  if (!runId) return true;
  const run = readRuns(dir).find((row) => row.id === runId);
  if (!run || run.paused || run.suspension) return false;
  const turn = run.turnStack?.find((id) =>
    run.stages.some((step) => step.turnId === id && step.status !== "done"),
  );
  if (!turn || !stepId) return true;
  return run.stages.some(
    (step) =>
      step.turnId === turn &&
      (step.id === stepId ||
        step.androidJobId === stepId ||
        step.androidContextIds?.includes(stepId)),
  );
}

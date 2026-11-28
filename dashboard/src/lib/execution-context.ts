import { readRuns, runsFile } from "./project-store";
import { writeTeamJson } from "./team-feed";
import { activeSteps, type ProjectRun } from "./project-plan";
import { busMaySend } from "./agent-message-bus";
import {
  contextCheckpointSummaries,
  createContextCheckpoint,
  markContextCheckpointsResumed,
} from "./context-checkpoint-store";

export const contextSendDeferredMessage =
  "대화 전환으로 다음 발송이 보관됐습니다. 원래 프로젝트에 복귀하면 이어집니다.";

export class ContextSendDeferred extends Error {
  constructor() {
    super(contextSendDeferredMessage);
    this.name = "ContextSendDeferred";
  }
}

export function pauseContext(dir: string, run: ProjectRun) {
  if (run.paused) return;
  createContextCheckpoint(dir, run, "사용자가 자동 발송 일시정지");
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
    const saved = createContextCheckpoint(dir, run, "다른 대화로 전환 · " + next.brief);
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
  const resumed = new Map<string, string>();
  for (const point of contextCheckpointSummaries(dir)) {
    const turn = point.interruptedByTurn;
    if (!turn || point.resumedAt) continue;
    const run = byId.get(point.runId);
    if (!run || run.paused || run.suspension ||
        run.stages.some(step => step.turnId === turn && step.status !== "done")) continue;

    const at = new Date().toISOString();
    resumed.set(point.id, at);
    run.resumeFrom = { checkpointId: point.id, at };
    (run.events ??= []).push({
      at,
      text: "같은 대화의 이전 주제로 복귀 · 기존 요청과 실제 회신 유지",
    });
    changed = true;
  }
  markContextCheckpointsResumed(dir, resumed);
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
  const at = new Date().toISOString();
  if (contextCheckpointSummaries(dir).some(point => point.id === suspended.checkpointId))
    markContextCheckpointsResumed(dir, new Map([[suspended.checkpointId, at]]));
  run.resumeFrom = { checkpointId: suspended.checkpointId, at };
  delete run.suspension;
  (run.events ??= []).push({
    at: new Date().toISOString(),
    text: "Hub가 저장한 작업 위치로 복귀 · 기존 요청 번호와 실제 회신 유지",
  });
}
export function saveTurnContext(dir: string, run: ProjectRun, turnId: string) {
  createContextCheckpoint(dir, run, "같은 대화의 새 주제 · " + turnId, turnId);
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
  if (runId.startsWith("bus:")) return busMaySend(dir,runId,stepId);
  const run = readRuns(dir).find((row) => row.id === runId);
  if (!run || run.paused || run.suspension) return false;
  const support = run.stages.find(step => step.continuity && step.id === stepId);
  if (support && !activeSteps(run).some(step => step.id === support.id)) return false;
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

export function contextMayUseAndroid(dir: string, runId?: string, stepId?: string) {
  if (!runId) return true;
  if (runId.startsWith("bus:")) return busMaySend(dir,runId,stepId);
  const run = readRuns(dir).find((row) => row.id === runId);
  if (!run || run.paused || run.suspension) return false;
  return !stepId || activeSteps(run).some(step =>
    step.id===stepId || step.androidJobId===stepId || step.androidContextIds?.includes(stepId));
}

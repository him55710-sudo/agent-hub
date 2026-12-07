import { agendaNames, councilResult, sealed } from "./kirio";
import { activeSteps, stageState, type ProjectRun, type Step } from "./project-plan";

export type ChecklistNote = { state: "saved" | "retry"; pageId?: string };
export type ChecklistStatus = "complete" | "hold" | "active";

export function projectCompletion(run: ProjectRun) {
  if (run.council) {
    if (run.council.state !== "complete") return;
    return run.council.rounds.findLast(round => round.agenda === "finalVote" && round.locked && round.closed)?.closed
      ?? run.council.rounds.findLast(round => round.closed)?.closed;
  }
  if (run.stages.length && run.stages.every(step => step.status === "done"))
    return run.stages.map(step => step.finished).filter((at): at is string => !!at && Number.isFinite(Date.parse(at))).sort().at(-1);
}

export function checklistStatus(run: ProjectRun): ChecklistStatus {
  if (run.council?.state === "complete" || (!run.council && run.stages.length && run.stages.every(step => step.status === "done")))
    return "complete";
  return run.paused || run.suspension || (run.council ? run.council.state === "hold" : run.stages.some(step => step.status === "attention"))
    ? "hold" : "active";
}

export function checklistTitle(run: ProjectRun) {
  return (run.contest ? run.title : run.brief.split("\n").find(line => line.trim()) || run.title).trim().slice(0, 180);
}

const seoulDate = new Intl.DateTimeFormat("en-CA", {timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit"});
export const completionDay = (at: string) => seoulDate.format(new Date(at));

export function checklistSteps(run: ProjectRun) {
  if (run.council) return run.council.rounds.map(round => ({
    id: round.id, label: agendaNames[round.agenda], status: round.closed ? round.locked ? "확정" : "회차 종료" : "진행 중",
    at: round.closed, detail: round.closed ? round.outcome : undefined, checked: Boolean(round.closed),
  }));
  return run.stages.map(step => ({
    id: step.id, label: step.role + " · " + step.work, status: stageState(step),
    at: step.finished, detail: step.detail, checked: step.status === "done",
  }));
}

// The command and checklist screens do not need transcripts, proposal material, or API envelopes.
export function workspaceOverview(runs: ProjectRun[]) {
  const activeIds = runs.flatMap(run => activeSteps(run).map(step => step.id));
  const verifiedIds = runs.filter(run => !run.council?.internalDraft && councilResult(run)).map(run => run.id);
  const actualReplies: Partial<Record<Step["role"], string>> = {};
  const compact = runs.map(run => {
    const { id, project, title, mode, at, paused, suspension, contextKind, contest, council } = run;
    const stages = run.stages.map(step => {
      const {id, role, work, status, started, finished, roundId, quota} = step;
      const hidden = sealed(run, step);
      if (mode === "connected" && !hidden && status === "done" && finished &&
          (step.browserReply || step.notionReply || step.androidJobId || step.cueWebhookReply || step.messengerReply) &&
          (!actualReplies[role] || actualReplies[role] < finished)) actualReplies[role] = finished;
      return {id, role, work, status, started, finished, roundId, quota,
        detail: hidden ? undefined : step.detail?.slice(0, 220),
        result: !hidden && contest?.kind === "submission" ? step.result?.slice(0, 1000) : undefined};
    });
    return {
      id, project, title, mode, at, paused, suspension, contextKind, contest, context: "", brief: run.brief.slice(0, 210), stages,
      council: council && {state: council.state, track: council.track, continuous: council.continuous, allowCode: council.allowCode,
        internalDraft: council.internalDraft, archiveProof: council.archiveProof,
        rounds: council.rounds.map(({id, agenda, opened, deadline, attempt, closed, outcome, locked}) =>
          ({id, agenda, opened, deadline, attempt, closed, locked, outcome: closed ? outcome : undefined, material: ""}))},
    } satisfies ProjectRun;
  });
  return { runs: compact, activeIds, verifiedIds, actualReplies };
}

export type WorkspaceOverview = ReturnType<typeof workspaceOverview>;

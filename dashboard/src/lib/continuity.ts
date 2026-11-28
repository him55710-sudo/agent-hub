import { agendaNames, extendMeeting, members, roundSteps, transportHeldRound, type Meeting } from "./kirio";
import type { ActiveRole } from "./operating-guide";
import type { ProjectRun, Step } from "./project-plan";

const supportWindow = 20 * 60_000;
const replyDelay = 15 * 60_000;
const quotaWindow = 60 * 60_000;
const evidenceWindow = 24 * 60 * 60_000;

export function quotaRetryAt(retryAfter: string | null, now = Date.now()) {
  const requested = retryAfter && /^\d+$/.test(retryAfter) ? now + Number(retryAfter) * 1000 :
    retryAfter ? Date.parse(retryAfter) : NaN;
  return Math.max(now + quotaWindow, Number.isFinite(requested) ? requested : 0);
}

export function retryConfirmedQuota(run: ProjectRun, step: Step, retryAt: number, now: number) {
  const round = eligibleRound(run, now);
  if (!round || (round.deadline <= now && !transportHeldRound(run, now))) return false;
  if (!roundSteps(run, round).includes(step) || !step.quota || step.status !== "attention" ||
      step.quotaRetried || !(retryAt <= now)) return false;
  if (transportHeldRound(run, now)) {
    extendMeeting(run, now);
    round.transportGraceUsed = true;
  }
  if (run.contest?.kind === "entry") round.deadline = Math.min(round.deadline, Date.parse(run.contest.deadline!));
  const detail = "서비스의 명시적인 사용량 제한 확인 · 대기 후 같은 서비스에서 한 번 재시도";
  Object.assign(step, { quotaRetried: true, quota: false, status: "pending", started: undefined,
    nextCheck: 0, nativeReply: undefined, detail });
  (run.events ??= []).push({at: new Date(now).toISOString(), role: step.role, stepId: step.id, text: detail});
  return true;
}

export const continuitySteps = (run: ProjectRun, round: Meeting) =>
  run.stages.filter(step => step.roundId === round.id && step.continuity);

function eligibleRound(run: ProjectRun, now: number) {
  const council = run.council;
  const round = council?.rounds.at(-1);
  if (run.mode !== "connected" || run.paused || run.suspension || !council || !round || round.closed ||
      (run.contest?.kind === "entry" && !(Date.parse(run.contest.deadline || "") > now)) ||
      (council.code && council.code.state !== "done")) return;
  if (council.state === "active" || transportHeldRound(run, now)) return round;
}

export function activeContinuitySteps(run: ProjectRun, now: number) {
  const round = eligibleRound(run, now);
  return round ? continuitySteps(run, round).filter(step => !step.quota &&
    step.status !== "done" && step.status !== "attention" && step.continuity!.until > now) : [];
}

function lastTime(step: Step, fallback: string) {
  return Date.parse(step.finished || step.started || fallback);
}

function lastRealReply(step: Step) {
  return step.status === "done" && !!step.result && !step.result.startsWith("오너가 확인한 인계문") &&
    !!(step.androidJobId || step.browserReply || step.cueWebhookReply || step.messengerReply ||
      step.notionReply || (step.threadId && step.replies?.some(reply => !reply.sent)));
}

export function recoverContinuity(
  run: ProjectRun,
  runs: ProjectRun[],
  ready: (role: ActiveRole) => boolean,
  now: number,
  stoppedBeforeSend: ReadonlySet<string> = new Set(),
) {
  const round = eligibleRound(run, now);
  if (!round || round.scopedFinal) return false;
  const primary = roundSteps(run, round);
  const held = Boolean(transportHeldRound(run, now));
  const blocked = primary.filter(step => step.status !== "done" &&
    (step.quota || step.status === "attention" || held ||
      (step.status === "waiting" && !!step.started && now - Date.parse(step.started) >= replyDelay)));
  const support = continuitySteps(run, round);
  let changed = false;
  for (const step of support) {
    if (step.status === "done" || step.status === "attention") continue;
    if (step.continuity!.until > now && !step.quota && (blocked.length || step.started)) continue;
    step.status = "attention";
    step.detail = step.quota ? "보완 작업의 실제 사용량 제한 확인" : blocked.length
      ? "보완 작업 확인 시간 만료 · 원래 요청과 회신 이력 보존" : "본 작업 진행 가능 · 추가 발송 종료";
    changed = true;
  }
  // A known unsent request can move to another recipient without consuming a delivery.
  if (!blocked.length || support.length >= 3 ||
      support.filter(step => !stoppedBeforeSend.has(step.id)).length >= 2 ||
      support.some(step => step.status !== "done" && step.status !== "attention")) return changed;

  const latest = new Map<ActiveRole, number>();
  const limited = new Map<ActiveRole, number>();
  for (const project of runs) {
    if (project.mode !== "connected") continue;
    for (const step of project.stages) {
      const at = lastTime(step, project.at);
      if (lastRealReply(step) && at >= now - evidenceWindow)
        latest.set(step.role, Math.max(at, latest.get(step.role) ?? 0));
      if (step.quota && at >= now - quotaWindow)
        limited.set(step.role, Math.max(at, limited.get(step.role) ?? 0));
    }
  }
  const role = members.filter(candidate =>
    !primary.some(step => step.role === candidate && step.status !== "done") &&
    !support.some(step => step.role === candidate) &&
    (latest.get(candidate) ?? 0) > (limited.get(candidate) ?? 0) && ready(candidate))
    .sort((a, b) => latest.get(b)! - latest.get(a)!)[0];
  if (!role) return changed;
  const missing = blocked.map(step => step.role);
  const cause = blocked.some(step => step.quota) ? "사용량 제한" :
    blocked.some(step => step.status === "attention") ? "연결 또는 확인 필요" : "회신 지연";
  const reviewOf = support.find(step => step.status === "done")?.id;
  const work = (reviewOf ? "보완 산출물 검토 · " : "보완 작업 · ") + agendaNames[round.agenda];
  const until = Math.min(now + supportWindow, run.contest?.kind === "entry" ? Date.parse(run.contest.deadline!) : Infinity);
  const step: Step = {
    id: crypto.randomUUID(), role, roundId: round.id, turnId: run.id, messageVersion: 2,
    status: "pending", work, continuity: { missing, cause, until, ...(reviewOf ? {reviewOf} : {}) },
  };
  run.stages.push(step);
  (run.events ??= []).push({at: new Date(now).toISOString(), role, stepId: step.id,
    text: missing.join(", ") + " · " + cause + " · " + role + "에게 독립 보완 작업 배정"});
  return true;
}

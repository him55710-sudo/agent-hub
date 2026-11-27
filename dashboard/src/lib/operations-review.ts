import { assign, createActor, createMachine } from "xstate";
import { agendaNames, isWorking, members, phaseDependencies, roundSteps, sealed } from "./kirio";
import type { ActivityEntry } from "./agent-activity";
import type { ActiveRole } from "./operating-guide";
import { activeSteps, type ProjectRun } from "./project-plan";
import { readRuns } from "./project-store";
import { readLocalJson } from "./local-json";
import { writeTeamJson } from "./team-feed";
import { join } from "node:path";
import { isHandoffInterruption, reviewHandoffRounds, type HandoffTiming } from "./handoff-review";

const minute = 60_000;
const windowMs = 28 * 24 * 60 * minute;
const initialWait = 12;
const minimumExamples = 12;
const followUpMinimum = 8;
const minimumGain = 1;
const initial = () => ({ waitMinutes: initialWait, evaluated: 0 });

type Trial = { before: number; candidate: number; baselineLoss: number; candidateLoss: number; holdout: number; accepted: boolean;
  mode?: "after-activation"; checkedAt?: number };
type FollowUp = { previous: number; since: number };
type Policy = ReturnType<typeof initial> & { through?: string; throughAt?: number; trials?: Trial[]; followUp?: FollowUp };
type Sample = HandoffTiming & { duration: number; interrupted: boolean };
type Cycle = { sample: Sample[]; newer: Sample[]; policy: Policy; split: number; now: number; trial?: Trial };
type Ledger = Partial<Record<ActiveRole, Policy>>;
const file = "operations-review.json";

function percentile90(sample: Sample[]) {
  const ordered = sample.map(row => row.duration).sort((a, b) => a - b);
  return Math.ceil(ordered[Math.ceil(ordered.length * 0.9) - 1]);
}

function loss(sample: Sample[], threshold: number) {
  // Alerting before a normal reply incurs a higher cost than displaying a short wait.
  return sample.reduce((sum, row) => sum + (row.duration > threshold
    ? 4 * Math.min(15, row.duration - threshold) : threshold - row.duration), 0) / sample.length;
}

const reviewMachine = createMachine({
  types: {} as { context: Cycle; input: Cycle },
  context: ({ input }) => input,
  initial: "checking",
  states: {
    checking: { always: [
      { guard: ({ context }) => !!context.policy.followUp && context.newer.length >= followUpMinimum, target: "rechecking" },
      { guard: ({ context }) => !!context.policy.followUp, target: "done" },
      { guard: ({ context }) => context.split >= 8 && context.sample.length - context.split >= 4, target: "evaluating" },
      { target: "done" },
    ] },
    evaluating: {
      entry: assign(({ context }) => {
        const split = context.split;
        const baseline = context.policy.waitMinutes;
        const candidate = Math.max(3, Math.min(30, percentile90(context.sample.slice(0, split))));
        const holdout = context.sample.slice(split);
        // A recurring cycle only adopts a better candidate. It can never trigger a resend.
        const baselineLoss = loss(holdout, baseline);
        const candidateLoss = loss(holdout, candidate);
        return { trial: { before: baseline, candidate, baselineLoss, candidateLoss, holdout: holdout.length,
          accepted: candidate !== baseline && candidateLoss + minimumGain <= baselineLoss, checkedAt: context.now } };
      }),
      always: "recording",
    },
    rechecking: {
      entry: assign(({ context }) => {
        const before = context.policy.followUp!.previous;
        const candidate = context.policy.waitMinutes;
        const baselineLoss = loss(context.newer, before);
        const candidateLoss = loss(context.newer, candidate);
        return { trial: { mode: "after-activation" as const, before, candidate, baselineLoss, candidateLoss,
          holdout: context.newer.length, accepted: candidateLoss < baselineLoss + minimumGain, checkedAt: context.now } };
      }),
      always: "recording",
    },
    recording: {
      entry: assign(({ context }) => {
        const trial = context.trial!;
        return { policy: {
          waitMinutes: trial.accepted ? trial.candidate : trial.before,
          through: context.sample.at(-1)!.stepId,
          throughAt: context.sample.at(-1)!.at,
          evaluated: context.sample.length,
          trials: [...(context.policy.trials || []), trial].slice(-12),
          ...(trial.accepted && !trial.mode ? {followUp:{previous:trial.before,since:context.now}} : {}),
        } };
      }),
      always: "done",
    },
    done: { type: "final" },
  },
});

function actualSamples(runs: ProjectRun[], journal: ActivityEntry[], now: number): Sample[] {
  const receipts = new Map<string, ActivityEntry>();
  for (const row of journal) {
    if (!row.runId || !row.stepId || row.direction !== "incoming" || row.reference ||
        row.actor !== row.role + " 실제 서비스") continue;
    const key = `${row.runId}/${row.stepId}/${row.role}/${row.jobId || ""}`;
    const previous = receipts.get(key);
    if (!previous || row.at > previous.at) receipts.set(key, row);
  }
  const samples: Sample[] = [];
  for (const run of runs) {
    if (run.mode !== "connected") continue;
    for (const step of run.stages) {
      if (step.status !== "done" || sealed(run, step) || !step.result || step.result.startsWith("오너가 확인한 인계문")) continue;
      const key = `${run.id}/${step.id}/${step.role}/`;
      const receipt = [step.androidJobId, step.browserJobId, step.cueWebhookJobId, step.pokeRequestId, step.id]
        .filter(Boolean).map(jobId => receipts.get(key + jobId)).find(Boolean) || receipts.get(key);
      const at = Date.parse(step.finished || "");
      const start = Date.parse(step.started || "");
      const received = Date.parse(receipt?.at || "");
      if (!receipt || !(received <= now) || !Number.isFinite(at) || !Number.isFinite(start) ||
          at <= start || at > now || at < now - windowMs || at - start > 180 * minute) continue;
      const interrupted = Boolean(run.events?.some(event => {
        const when = Date.parse(event.at);
        return when >= start && when <= at && isHandoffInterruption(event.text);
      }));
      samples.push({ role: step.role, runId: run.id, stepId: step.id, at, started: start, duration: (at - start) / minute,
        source: receipt.channel, interrupted });
    }
  }
  return samples.sort((a, b) => a.at - b.at || a.stepId.localeCompare(b.stepId));
}

function validationStart(sample: Sample[], previous: Policy) {
  if (sample.length < minimumExamples) return sample.length;
  const previousIndex = sample.findIndex(row => row.stepId === previous.through);
  if (previousIndex >= 0) return previousIndex + 1;
  if (previous.throughAt !== undefined) {
    const firstNew = sample.findIndex(row => row.at > previous.throughAt!);
    return firstNew === -1 ? sample.length : Math.max(8, firstNew);
  }
  return Math.floor(sample.length * 2 / 3);
}

function seedFollowUp(policy: Policy, now: number): Policy {
  if (policy.followUp || policy.trials?.some(trial => trial.mode === "after-activation")) return policy;
  // Historical trials did not store when the revised threshold entered use.
  // Observe only new work after this installation starts checking it.
  const adoption = policy.trials?.findLast(trial => trial.accepted);
  return adoption && adoption.candidate === policy.waitMinutes && adoption.before !== adoption.candidate
    ? {...policy,followUp:{previous:adoption.before,since:now}} : policy;
}

export function makeOperationsReview(runs: ProjectRun[], journal: ActivityEntry[], ledger: Ledger, now = Date.now(), timezone = "Asia/Seoul") {
  const samples = actualSamples(runs, journal, now);
  const formatHour = new Intl.DateTimeFormat("en-GB", { timeZone: timezone, hourCycle: "h23", hour: "2-digit" });
  const active = runs.filter(run => run.mode === "connected").flatMap(run => activeSteps(run).map(step => ({ run, step })));
  const next: Ledger = { ...ledger };
  const roles = members.map(role => {
    const own = samples.filter(row => row.role === role && !row.interrupted);
    const prior = seedFollowUp(ledger[role] || initial(), now);
    const followUp = prior.followUp;
    const newer = followUp ? own.filter(row => row.started >= followUp.since) : [];
    const actor = createActor(reviewMachine, { input: { sample: own, newer, policy: prior, split: validationStart(own, prior), now } }).start();
    const policy = actor.getSnapshot().context.policy;
    actor.stop();
    next[role] = policy;
    const hours = Array.from({ length: 24 }, (_, hour) => ({ hour, requests: 0, replies: 0 }));
    const counted = new Set<string>();
    for (const row of journal) {
      const at = Date.parse(row.at);
      if (row.role !== role || row.reference || row.direction === "event" || at < now - windowMs ||
          at > now || !Number.isFinite(at) || (row.direction === "incoming" && row.actor !== role + " 실제 서비스")) continue;
      const key = `${row.direction}/${row.jobId || row.id}`;
      if (counted.has(key)) continue;
      counted.add(key);
      hours[Number(formatHour.format(at))][row.direction === "incoming" ? "replies" : "requests"] += 1;
    }
    const sources: Record<string, number> = {};
    for (const sample of own) sources[sample.source] = (sources[sample.source] || 0) + 1;
    const samplesByPeriod: Sample[][] = [[],[],[],[]];
    for (const sample of own) samplesByPeriod[Math.floor(Number(formatHour.format(sample.started))/6)].push(sample);
    const periods = samplesByPeriod.map((sample, index) => ({ startHour: index * 6, count: sample.length,
      p90: sample.length >= followUpMinimum ? percentile90(sample) : null }));
    return { role, hours, policy, sampleSize: own.length,
      sources, periods, followUp: policy.followUp ? {count:newer.length, required:followUpMinimum} : undefined,
      p90: own.length ? percentile90(own) : null };
  });
  const inbox = active.flatMap(({ run, step }) => {
    const waiting = (now - Date.parse(step.started || "")) / minute;
    const limit = next[step.role]?.waitMinutes ?? initialWait;
    if (step.status !== "attention" && (step.status !== "waiting" || !Number.isFinite(waiting) || waiting < limit)) return [];
    const reason = step.quota ? "사용량 한도" : step.status === "attention" ? "연결 또는 응답 형식 확인" : "응답 대기 기준 초과";
    return [{ role: step.role, runId: run.id, stepId: step.id, reason,
      minutes: Number.isFinite(waiting) ? Math.max(0, Math.floor(waiting)) : null }];
  });
  const handoffs = runs.filter(run => run.mode === "connected" && !run.paused && !run.suspension).flatMap(run => {
    const council = run.council, round = council?.rounds.at(-1);
    if (!council || council.state !== "active" || !round || !isWorking(round.agenda)) return [];
    const stages = roundSteps(run, round);
    const ready = new Set(stages.filter(step => step.status === "done").map(step => step.role));
    const dependencies = phaseDependencies(council, round);
    const blocked = stages.filter(step => step.status !== "done").flatMap(step => {
      const waitingOn = (dependencies?.[step.role] || []).filter(role => !ready.has(role));
      return waitingOn.length ? [{ role: step.role, stepId: step.id, waitingOn }] : [];
    });
    return blocked.length ? [{ runId: run.id, title: run.title, phase: agendaNames[round.agenda], blocked }] : [];
  });
  return { report: { timezone, days: 28, roles, inbox, handoffs, handoffReview: reviewHandoffRounds(runs, samples) }, next };
}

export function operationsReview(dir: string, journal: ActivityEntry[], runs = readRuns(dir)) {
  const ledger = readLocalJson<Ledger>(join(dir, file), {});
  const { report, next } = makeOperationsReview(runs, journal, ledger);
  if (JSON.stringify(next) !== JSON.stringify(ledger)) writeTeamJson(dir, file, next);
  return report;
}

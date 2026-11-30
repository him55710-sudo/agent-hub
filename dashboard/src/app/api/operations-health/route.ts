import { NextResponse } from "next/server";
import { androidBusy, androidJobs } from "@/lib/android-bridge";
import { agentTransports } from "@/lib/agent-transports";
import { browserJobs } from "@/lib/browser-bridge";
import { contestDeadline, readDesk } from "@/lib/contest-desk";
import { getConfig } from "@/lib/env";
import { members, roundSteps, transportHeldContestRound } from "@/lib/kirio";
import { liveHub } from "@/lib/live-hub";
import { readLocalRoundtable } from "@/lib/local-roundtable";
import { projectEngineHealth } from "@/lib/project-engine";
import { activeSteps } from "@/lib/project-plan";
import { readRuns } from "@/lib/project-store";
import { telegramState } from "@/lib/telegram-hub";

export const dynamic = "force-dynamic";

function hasInFlightWork(dir: string) {
  return androidBusy() ||
    androidJobs(dir).some(job => job.state === "sending") ||
    browserJobs(dir).some(job => ["prepared", "sending"].includes(job.state)) ||
    (readLocalRoundtable(dir).jobs ?? []).some(job => ["queued", "running"].includes(job.status)) ||
    liveHub(dir).snapshot().rooms.some(room => room.sessions.some(session => ["working", "waiting"].includes(session.status)));
}

export function GET(request: Request) {
  const dir = getConfig().localDir;
  if (!dir) return new NextResponse(null, { status: 404 });

  try {
    const now = Date.now();
    const engine = projectEngineHealth(now);
    if (new URL(request.url).searchParams.get("view") === "recovery") {
      return NextResponse.json({
        ok: true,
        engine,
        safeToRestart: engine.state === "stale" && engine.busyJobs === 0 && !hasInFlightWork(dir),
      }, { headers: { "Cache-Control": "no-store" } });
    }

    const runs = readRuns(dir);
    const all = runs.flatMap(run => run.stages);
    const active = runs
      .filter(run => contestDeadline(run.contest) > now)
      .flatMap(run => activeSteps(run));
    const heldRounds = runs.flatMap(run => {
      const round = transportHeldContestRound(run, now);
      return round ? [roundSteps(run, round)] : [];
    });
    const held = heldRounds.flat().filter(step => step.status !== "done");
    const browser = browserJobs(dir);
    const trackedIds = new Set([...active, ...held].map(step => step.browserJobId || step.id));
    const desk = readDesk(dir);
    const lastScan = desk.scans.at(-1);
    const scanRun = lastScan && runs.find(run => run.id === lastScan.id);
    const scanStep = scanRun?.stages.findLast(step => step.role === "Instinct");
    const telegram = telegramState(dir);
    let transports;
    try { transports = agentTransports(dir, now); } catch { /* Route evidence may be temporarily unavailable. */ }
    return NextResponse.json({
      ok: true,
      checkedAt: new Date(now).toISOString(),
      engine,
      transports,
      telegram: {
        enabled: telegram.enabled,
        groupBound: !!telegram.contestRoom,
        needsAttention: !!telegram.issue,
      },
      contests: {
        enabled: desk.enabled,
        nextScanAt: desk.next,
        needsAttention: !!desk.issue,
        discoveryRetry: desk.enabled ? desk.discoveryRetry ?? null : null,
        lastScan: lastScan ? {
          day: lastScan.day,
          collected: lastScan.count,
          state: lastScan.imported ? "imported" : scanStep?.status === "done" ? "received" :
            scanRun && contestDeadline(scanRun.contest) <= now ? "expired" : scanStep?.status ?? "missing",
        } : null,
        roundsOnHold: runs.filter(run => run.contest?.kind === "entry" && run.council?.state === "hold" &&
          (!run.contest.deadline || Date.parse(run.contest.deadline) > now)).length,
        transportHolds: heldRounds.length,
      },
      agents: members.map(role => {
        const work = active.filter(step => step.role === role);
        const heldWork = held.filter(step => step.role === role);
        const oldestWaitingAt = [...work, ...heldWork]
          .filter(step => step.status === "waiting" && step.started)
          .map(step => step.started!).sort()[0] ?? null;
        const unconfirmed = browser.filter(job => job.role === role && trackedIds.has(job.id) &&
          ["sending", "uncertain"].includes(job.state) && !job.outgoing);
        const lastCompletedAt = all.reduce<string | null>((latest, step) =>
          step.role === role && step.status === "done" && step.finished && (!latest || step.finished > latest)
            ? step.finished : latest, null);
        return {
          role,
          pending: work.filter(step => step.status === "pending").length,
          working: work.filter(step => step.status === "working").length,
          waiting: work.filter(step => step.status === "waiting").length,
          attention: work.filter(step => step.status === "attention").length,
          quota: work.some(step => step.quota),
          transportHeld: heldWork.length,
          oldestWaitingAt,
          unconfirmedBrowserSends: unconfirmed.length,
          oldestUnconfirmedBrowserAt: unconfirmed.map(job => job.at).sort()[0] ?? null,
          lastCompletedAt,
        };
      }),
    }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ ok: false, code: "local-state-unavailable" }, { status: 503 });
  }
}

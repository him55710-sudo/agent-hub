import { NextResponse } from "next/server";
import { browserJobs } from "@/lib/browser-bridge";
import { contestDeadline, readDesk } from "@/lib/contest-desk";
import { getConfig } from "@/lib/env";
import { members } from "@/lib/kirio";
import { projectEngineHealth } from "@/lib/project-engine";
import { activeSteps } from "@/lib/project-plan";
import { readRuns } from "@/lib/project-store";
import { telegramState } from "@/lib/telegram-hub";

export const dynamic = "force-dynamic";

export function GET() {
  const dir = getConfig().localDir;
  if (!dir) return new NextResponse(null, { status: 404 });

  try {
    const now = Date.now();
    const runs = readRuns(dir);
    const all = runs.flatMap(run => run.stages);
    const active = runs
      .filter(run => contestDeadline(run.contest) > now)
      .flatMap(activeSteps);
    const browser = browserJobs(dir);
    const activeIds = new Set(active.map(step => step.browserJobId || step.id));
    const desk = readDesk(dir);
    const lastScan = desk.scans.at(-1);
    const scanRun = lastScan && runs.find(run => run.id === lastScan.id);
    const scanStep = scanRun?.stages.findLast(step => step.role === "Instinct");
    const telegram = telegramState(dir);
    return NextResponse.json({
      ok: true,
      checkedAt: new Date(now).toISOString(),
      engine: projectEngineHealth(now),
      telegram: {
        enabled: telegram.enabled,
        groupBound: !!telegram.contestRoom,
        needsAttention: !!telegram.issue,
      },
      contests: {
        enabled: desk.enabled,
        nextScanAt: desk.next,
        needsAttention: !!desk.issue,
        lastScan: lastScan ? {
          day: lastScan.day,
          collected: lastScan.count,
          state: lastScan.imported ? "imported" : scanStep?.status === "done" ? "received" :
            scanRun && contestDeadline(scanRun.contest) <= now ? "expired" : scanStep?.status ?? "missing",
        } : null,
        roundsOnHold: runs.filter(run => run.contest?.kind === "entry" && run.council?.state === "hold" &&
          (!run.contest.deadline || Date.parse(run.contest.deadline) > now)).length,
      },
      agents: members.map(role => {
        const work = active.filter(step => step.role === role);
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
          unconfirmedBrowserSends: browser.filter(job => job.role === role && activeIds.has(job.id) &&
            ["sending", "uncertain"].includes(job.state) && !job.outgoing).length,
          lastCompletedAt,
        };
      }),
    }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ ok: false, code: "local-state-unavailable" }, { status: 503 });
  }
}

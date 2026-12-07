import { isWorking, type Meeting } from "./kirio";
import type { ActiveRole } from "./operating-guide";
import type { ProjectRun } from "./project-plan";

export type HandoffTiming = { runId: string; stepId: string; role: ActiveRole; started: number; at: number; source: string };
const seconds = (milliseconds: number) => Math.round(milliseconds / 1000);
export const isHandoffInterruption = (text: string) => /중지|일시정지|복귀|오너가 재개/.test(text);

function approvedGraph(round: Meeting, history: Meeting[]) {
  if (round.dispatchDependencies) return round.dispatchDependencies;
  // Older runs only attest the revision graph when the original locked vote carries it.
  if (round.agenda === "revise") return history.findLast(item => item.agenda === "planVote" && item.locked && item.closed)?.revisionDependencies;
}

export function reviewHandoffRounds(runs: ProjectRun[], evidence: HandoffTiming[]) {
  const byStep = new Map(evidence.map(row => [row.runId + "/" + row.stepId, row]));
  const phases = runs.filter(run => run.mode === "connected").flatMap(run => {
    const history = run.council?.rounds || [];
    return history.flatMap((round, index) => {
      if (!round.closed || !isWorking(round.agenda)) return [];
      const opened = Date.parse(round.opened);
      const closed = Date.parse(round.closed);
      if (!Number.isFinite(opened) || !Number.isFinite(closed) || closed < opened) return [];
      const interruptions = (run.events || []).filter(event => isHandoffInterruption(event.text))
        .map(event => Date.parse(event.at)).filter(at => at >= opened && at <= closed);
      const steps = run.stages.filter(step => step.roundId === round.id);
      const rows = steps.map(step => byStep.get(run.id + "/" + step.id)).filter((row): row is HandoffTiming =>
        Boolean(row && row.started >= opened && row.at <= closed && row.at > row.started));
      if (rows.length < 2) return [];
      const all = rows.length === steps.length && new Set(rows.map(row => row.role)).size === rows.length;
      const graph = all ? approvedGraph(round, history.slice(0, index)) : undefined;
      const byRole = new Map(rows.map(row => [row.role, row]));
      const measured = rows.map(row => {
        const parents = graph?.[row.role] || [];
        const available = parents.map(role => byRole.get(role)?.at);
        const earliest = graph && available.every(at => at !== undefined)
          ? Math.max(opened, ...(available as number[])) : undefined;
        const coherent = earliest !== undefined && row.started >= earliest;
        const wait = coherent && !interruptions.some(at => at >= earliest && at <= row.started)
          ? seconds(row.started - earliest) : null;
        return {
          role: row.role, stepId: row.stepId, source: row.source, parents, wait, coherent,
          response: seconds(row.at - row.started), started: row.started, received: row.at,
        };
      });
      // A round with a contradictory or incomplete dependency record has no measured post-handoff gap.
      const coherent = Boolean(graph && measured.every(row => row.coherent));
      return [{
        runId: run.id, id: round.id, agenda: round.agenda, at: round.closed,
        observed: rows.length, assigned: steps.length, span: seconds(Math.max(...rows.map(row => row.at)) - Math.min(...rows.map(row => row.started))),
        interruptions: interruptions.length,
        graphVerified: coherent, rows: measured.map(({ coherent: _coherent, ...row }) => coherent ? row : { ...row, parents: [], wait: null }),
      }];
    });
  }).sort((a, b) => b.at.localeCompare(a.at));

  const findings = new Map<string, { role: ActiveRole; source: string; rounds: Set<string>; gaps: number[] }>();
  for (const phase of phases) {
    for (const row of phase.rows) {
      if (row.wait === null || row.wait < 90) continue;
      const key = row.role + "/" + row.source;
      const item = findings.get(key) || { role: row.role, source: row.source, rounds: new Set<string>(), gaps: [] };
      item.rounds.add(phase.id);
      item.gaps.push(row.wait);
      findings.set(key, item);
    }
  }
  const repeated = [...findings.values()].filter(item => item.rounds.size >= 2).map(item => ({
    role: item.role, source: item.source, rounds: item.rounds.size, maxWait: Math.max(...item.gaps),
  })).sort((a, b) => b.rounds - a.rounds || b.maxWait - a.maxWait);
  return { rounds: phases.slice(0, 8), repeated };
}

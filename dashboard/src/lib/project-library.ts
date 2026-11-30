import { activeSteps, stageState, type ProjectRun } from "./project-plan";

export type SourceRoom = {
  id: string;
  kind: "mail" | "chat";
  project: string;
  title: string;
  role: string;
  at: string;
  assignment?: "manual" | "automatic";
};
export type Folder = { id: string; title: string };
export type FinalWork = {
  id: string;
  project: string;
  title: string;
  role: string;
  at: string;
  kind: "file" | "text" | "link";
  origin: "agent" | "owner" | "selected" | "gmail";
  sourceUrl?: string;
  runId?: string;
  stepId?: string;
  filename?: string;
  size?: number;
  url?: string;
};
export type WorkDetail = FinalWork & { text?: string };
export const titleOf = (run: ProjectRun) =>
  run.brief.trim().split("\n")[0] || run.title;
export function activityOf(run: ProjectRun) {
  const steps = activeSteps(run), step=steps[0];
  if (!step) return "완료";
  if (run.paused) return "일시정지";
  if (steps.length>1) return steps.map(s=>s.role+" · "+stageState(s)).join(" / ");
  if (step.quota) return step.role + " · 사용량 제한";
  return (
    step.role +
    " · " +
    {
      pending: "차례 대기",
      working: /대기|확인 후/.test(step.detail || "") ? "실행 대기" : "작업 중",
      waiting: "회신 대기",
      attention: "확인 필요",
      done: "완료",
    }[step.status]
  );
}
export function latestAt(run: ProjectRun) {
  return [
    run.at,
    ...(run.turns || []).map((t) => t.at),
    ...(run.events || []).map((e) => e.at),
    ...run.stages.map((s) => s.finished || s.started || run.at),
  ]
    .sort()
    .at(-1)!;
}
export function agentFinals(runs: ProjectRun[]): WorkDetail[] {
  const found: WorkDetail[] = [];
  for (const run of runs)
    for (const step of run.stages) {
      if (step.status !== "done" || !step.result) continue;
      const base = {
        project: run.project,
        role: step.role,
        at: step.finished || run.at,
        runId: run.id,
        stepId: step.id,
        origin: "agent" as const,
      };
      const body = step.result.replace(/^오너가 확인한 인계문\s*\n/, "");
      for (const [i, m] of Array.from(
        body.matchAll(/^AUTOSS-FINAL (https:\/\/\S+) \| ([^\n]{1,240})$/gm),
      ).entries()) {
        try {
          const url = new URL(m[1]);
          if (url.username || url.password) continue;
          found.push({
            ...base,
            id: "link-" + step.id + "-" + i,
            kind: "link",
            url: url.href,
            title: m[2].trim(),
          });
        } catch {}
      }
      const text = body.match(
        /^AUTOSS-FINAL-TEXT ([^\n]{1,240})\r?\n([\s\S]+?)\r?\nAUTOSS-END\s*$/m,
      );
      if (text?.[2].trim())
        found.push({
          ...base,
          id: "text-" + step.id,
          kind: "text",
          title: text[1].trim(),
          text: text[2].trim(),
        });
    }
  return found;
}

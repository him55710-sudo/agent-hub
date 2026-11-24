import { createHash } from "node:crypto";
import { sharedReports, type AgentQuestion } from "./agent-questions";
import { androidApps } from "./android-conversations";
import type { AndroidJob } from "./android-bridge";
type Scope = { project: string; runId: string; stepId: string; closed: boolean };
export function nativeJobQuestions(jobs: AndroidJob[], scopes: Map<string, Scope>) {
  const found = new Map<string, AgentQuestion>();
  for (const job of jobs) {
    if (job.state !== "reply" || !job.reply || !job.device || !(job.role in androidApps) || androidApps[job.role as keyof typeof androidApps] !== job.device.package) continue;
    const scope = scopes.get(job.id), allowed = [job.id, scope?.stepId].filter(Boolean) as string[];
    for (const report of sharedReports(job.reply)) {
      if (!allowed.some(id => report.key === id || report.key.startsWith(id + "-"))) continue;
      const id = createHash("sha256").update(JSON.stringify(["native-question",job.role,report.key])).digest("hex").slice(0,32);
      const prior = found.get(id);
      if (!report.question && !prior) continue;
      found.set(id, { id, role:job.role, source:"BlueStacks", question:report.question || prior!.question,
        reportId:report.key, at:job.replyAt || job.at, topic:job.origin?.title || job.role + " 실제 앱",
        url:scope ? "#room/" + scope.runId + "/" + scope.stepId : "#agent/" + job.role + "/channels",
        ...(scope ? {project:scope.project,runId:scope.runId,stepId:scope.stepId} : {}),
        closed:report.closed || scope?.closed || prior?.closed, via:job.device.package });
    }
  }
  return [...found.values()];
}

import { checkCodex, runCodexJob } from "./local-codex";
import { claimLocalJob, deferProjectJob, finishLocalJob, interruptLocalJobs, readLocalRoundtable } from "./local-roundtable";

type Worker = {
  connection: { ready: boolean; detail: string; usageState?: "limited"|"near"|"unknown"; retryAt?:number };
  checkedAt: number;
  busy: boolean;
  nextCheck: number;
};

const host = globalThis as typeof globalThis & { agentHubWorker?: Worker };

export function startLocalWorker(directory: string) {
  if (host.agentHubWorker) return host.agentHubWorker;
  const worker: Worker = {
    connection: { ready: false, detail: "Codex 로그인과 기본 사용량 확인 중" }, checkedAt: 0, busy: false, nextCheck: 0,
  };
  host.agentHubWorker = worker;
  try { interruptLocalJobs(directory); } catch (error) { console.error("Agent Hub job recovery:", error); }

  async function tick() {
    if (worker.busy) return;
    worker.busy = true;
    try {
      const queued = readLocalRoundtable(directory).jobs?.some((job) => job.status === "queued");
      if (worker.nextCheck > Date.now()) return;
      if (!queued && Date.now() - worker.checkedAt < 45_000) return;
      const connection = await checkCodex();
      worker.connection = { ready: connection.ready, detail: connection.detail, usageState:connection.usageState, retryAt:connection.retryAt };
      worker.checkedAt = Date.now();
      worker.nextCheck = connection.ready ? 0 : Math.min(connection.retryAt ?? Date.now() + 300_000, Date.now() + 900_000);
      if (!queued || !connection.ready || !connection.executable) return;

      const task = claimLocalJob(directory);
      if (!task) return;

      let result: Awaited<ReturnType<typeof runCodexJob>>;
      try {
        result = await runCodexJob(connection.executable, task.job.role, task.body);
      } catch (error) {
        if (task.job.projectStep) {
          const current = await checkCodex();
          if (!current.ready) {
            worker.connection = { ready:current.ready, detail:current.detail, usageState:current.usageState, retryAt:current.retryAt };
            worker.checkedAt = Date.now();
            worker.nextCheck = Math.min(current.retryAt ?? Date.now() + 300_000, Date.now() + 900_000);
            deferProjectJob(directory, task.job.id, current.detail);
            return;
          }
        }
        finishLocalJob(directory, task.job.id, { status: "failed", body: error instanceof Error ? error.message : "Codex 실행이 실패했습니다." });
        return;
      }
      finishLocalJob(directory, task.job.id, { status: "completed", body: result });
    } catch (error) {
      console.error("Agent Hub job worker:", error);
    } finally {
      worker.busy = false;
    }
  }

  setInterval(() => void tick(), 3_000).unref();
  void tick();
  return worker;
}

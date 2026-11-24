"use client";

import { AGENTS } from "@/lib/agents";
import type { LocalJob, LocalJobsResponse } from "@/lib/types";
import { AgentBadge, cn, Panel } from "./ui";

const LABELS: Record<LocalJob["status"], string> = {
  queued: "대기", running: "실행 중", completed: "완료", failed: "실패", blocked: "보류", interrupted: "중단",
};

export default function LocalJobsPanel({ data, onJump }: {
  data: LocalJobsResponse | null;
  onJump: (rtId: string) => void;
}) {
  const jobs = data?.jobs ?? [];
  const connection = data?.connection;
  const ready = connection?.ready ?? false;
  return (
    <Panel className="shrink-0" title="Codex 작업 현황" subtitle={connection?.detail ?? "Codex 연결 확인 중"}
      actions={<span className={cn("chip", ready ? "border-emerald-500/40 text-emerald-200" : "border-slate-700 text-slate-400")}>{ready ? "연결" : "확인 필요"}</span>}
      bodyClassName="overflow-auto">
      <div className="flex flex-wrap gap-1.5 border-b border-slate-800 px-3 py-2.5">
        {AGENTS.map((agent) => {
          const active = jobs.find((job) => job.role === agent.key && (job.status === "running" || job.status === "queued"));
          return <span key={agent.key} title={agent.role} className="inline-flex items-center gap-1">
            <AgentBadge name={agent.key} />
            {active ? <span className="text-[10px] text-sky-200">{LABELS[active.status]}</span> : null}
          </span>;
        })}
      </div>
      {jobs.length ? <ul className="max-h-64 divide-y divide-slate-800 overflow-y-auto">
        {jobs.map((job) => <li key={job.id} className="px-3 py-2">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <strong className="text-slate-100">{job.role}</strong>
            <span className={job.status === "completed" ? "text-emerald-300" : job.status === "running" ? "text-sky-300" : "text-slate-400"}>{LABELS[job.status]}</span>
            <button type="button" onClick={() => onJump(job.resultRtId ?? job.requestRtId)} className="focus-ring ml-auto rounded text-sky-300 hover:text-sky-100">
              {job.resultRtId ? `결과 ${job.resultRtId}` : `요청 ${job.requestRtId}`}
            </button>
          </div>
          {job.detail ? <p className="mt-1 text-xs text-slate-400">{job.detail}</p> : null}
        </li>)}
      </ul> : <p className="px-3 py-3 text-xs text-slate-400">작성 칸의 ‘Codex 위임’에서 역할을 골라 작업을 맡길 수 있습니다.</p>}
    </Panel>
  );
}

"use client";

import { useState } from "react";
import type { CodexRun } from "@/lib/types";
import {
  cn,
  EmptyState,
  IconExternal,
  IconSpinner,
  IconTerminal,
  Panel,
  TimeAgo,
} from "./ui";

function runStyle(run: CodexRun): { label: string; cls: string; dot: string } {
  if (run.status === "in_progress")
    return {
      label: "실행 중",
      cls: "border-sky-500/40 bg-sky-500/10 text-sky-200",
      dot: "bg-sky-400 animate-pulse-soft",
    };
  if (run.status === "queued" || run.status === "waiting" || run.status === "pending")
    return {
      label: "대기",
      cls: "border-slate-600 bg-slate-700/30 text-slate-300",
      dot: "bg-slate-400",
    };
  switch (run.conclusion) {
    case "success":
      return {
        label: "성공",
        cls: "border-emerald-500/40 bg-emerald-500/10 text-emerald-200",
        dot: "bg-emerald-400",
      };
    case "failure":
    case "timed_out":
      return {
        label: run.conclusion === "timed_out" ? "시간 초과" : "실패",
        cls: "border-rose-500/40 bg-rose-500/10 text-rose-200",
        dot: "bg-rose-400",
      };
    case "cancelled":
      return {
        label: "취소",
        cls: "border-slate-600 bg-slate-700/30 text-slate-400",
        dot: "bg-slate-500",
      };
    default:
      return {
        label: run.conclusion ?? run.status,
        cls: "border-slate-700 bg-slate-800/60 text-slate-400",
        dot: "bg-slate-500",
      };
  }
}

type Props = {
  configured: boolean;
  runs: CodexRun[];
  message?: string | null;
  loading: boolean;
  workflowUrl: string;
  onOpenRunner: () => void;
  className?: string;
};

export default function CodexPanel({
  configured,
  runs,
  message,
  loading,
  workflowUrl,
  onOpenRunner,
  className,
}: Props) {
  return (
    <Panel
      className={className}
      title={
        <span className="flex items-center gap-2">
          <IconTerminal className="h-3.5 w-3.5 text-sky-300" />
          Windows Codex 러너
        </span>
      }
      subtitle="오너 PC self-hosted · codex-runner.yml"
      actions={
        <>
          <button
            type="button"
            onClick={onOpenRunner}
            className="focus-ring inline-flex items-center gap-1 rounded-lg border border-sky-500/40 bg-sky-500/10 px-1.5 py-1 text-[10.5px] font-semibold text-sky-100 hover:bg-sky-500/20"
          >
            + 작업 실행
          </button>
          <a
            href={workflowUrl}
            target="_blank"
            rel="noreferrer noopener"
            className="focus-ring rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
            title="GitHub Actions 에서 보기"
          >
            <IconExternal />
          </a>
        </>
      }
      bodyClassName="overflow-y-auto"
    >
      {!configured ? (
        <EmptyState
          title="GitHub 토큰이 없습니다"
          hint={
            <span>
              <span className="font-mono text-slate-400">GITHUB_TOKEN</span> (Actions: read/write)을
              넣으면 실행 기록 조회와 원클릭 실행이 켜집니다.
            </span>
          }
        />
      ) : message ? (
        <div className="m-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 px-2.5 py-2 text-[11px] leading-relaxed text-amber-100">
          {message}
        </div>
      ) : null}

      {configured && runs.length === 0 && !message ? (
        <EmptyState
          title={loading ? "실행 기록을 불러오는 중…" : "아직 실행 기록이 없습니다"}
          hint="「+ 작업 실행」으로 첫 Codex 작업을 요청하면 이 목록에 나타납니다."
        />
      ) : null}

      {runs.length > 0 ? (
        <ul className="divide-y divide-slate-800/60">
          {runs.map((run) => {
            const style = runStyle(run);
            return (
              <li key={run.id} className="px-3 py-2 hover:bg-slate-800/25">
                <div className="flex items-center gap-1.5">
                  <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", style.dot)} />
                  <span className="font-mono text-[10px] text-slate-500">#{run.runNumber}</span>
                  <span className={cn("chip shrink-0", style.cls)}>{style.label}</span>
                  <span className="ml-auto shrink-0 text-[10px] text-slate-500">
                    <TimeAgo iso={run.createdAt} />
                  </span>
                  <a
                    href={run.url}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="focus-ring shrink-0 rounded p-0.5 text-slate-500 hover:text-sky-300"
                    title="실행 로그 열기"
                  >
                    <IconExternal className="h-3 w-3" />
                  </a>
                </div>
                <p className="mt-0.5 truncate pl-3 text-[11.5px] text-slate-300" title={run.title}>
                  {run.title || "(제목 없음)"}
                </p>
                <p className="pl-3 text-[10px] text-slate-600">
                  {run.branch ? `${run.branch} · ` : ""}
                  {run.event}
                  {run.actor ? ` · ${run.actor}` : ""}
                </p>
              </li>
            );
          })}
        </ul>
      ) : null}

      <p className="border-t border-slate-800/60 px-3 py-1.5 text-[10px] leading-relaxed text-slate-600">
        러너가 꺼져 있으면 실행은 <span className="font-mono text-slate-500">queued</span> 로
        대기합니다. 저장소는 반드시 Private 이어야 합니다.
      </p>
    </Panel>
  );
}

export function CodexRunModal({
  open,
  busy,
  defaultRepo,
  onClose,
  onRun,
}: {
  open: boolean;
  busy: boolean;
  defaultRepo: string;
  onClose: () => void;
  onRun: (prompt: string) => Promise<void>;
}) {
  const [prompt, setPrompt] = useState(
    "저장소 최신 상태를 점검하고 테스트를 실행한 뒤 결과를 라운드테이블에 3줄로 남겨 주세요.",
  );

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/80 p-3 backdrop-blur-sm sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-label="Codex 작업 실행"
      onClick={(event) => {
        if (event.target === event.currentTarget && !busy) onClose();
      }}
    >
      <div className="w-full max-w-lg animate-fade-in rounded-2xl border border-slate-700 bg-slate-900 p-4 shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-100">
              <IconTerminal className="h-4 w-4 text-sky-300" />
              Codex 작업 실행
            </h3>
            <p className="mt-1 text-[11px] leading-relaxed text-slate-500">
              오너 Windows PC 의 self-hosted 러너에서 <span className="font-mono">codex exec</span>{" "}
              가 실행됩니다. 대상 저장소: <span className="font-mono text-slate-400">{defaultRepo}</span>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="focus-ring rounded-lg px-2 py-1 text-[11px] text-slate-400 hover:text-slate-200 disabled:opacity-40"
          >
            닫기
          </button>
        </div>

        <textarea
          value={prompt}
          onChange={(event) => setPrompt(event.target.value.slice(0, 4000))}
          rows={6}
          className="mt-3 w-full resize-y rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2.5 text-[12.5px] leading-relaxed text-slate-100 placeholder:text-slate-600 focus:border-sky-600/60 focus:outline-none"
          placeholder="Codex 에게 줄 작업 지시를 적으세요."
        />

        <div className="mt-1 flex items-center justify-between text-[10px] text-slate-600">
          <span>RT 기록이 함께 남습니다 (대상 Codex · 유형 Codex 실행)</span>
          <span>{prompt.length}/4000</span>
        </div>

        <div className="mt-3 flex justify-end gap-1.5">
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="focus-ring rounded-lg border border-slate-700 px-3 py-1.5 text-[11.5px] text-slate-300 hover:border-slate-500 disabled:opacity-40"
          >
            취소
          </button>
          <button
            type="button"
            disabled={busy || prompt.trim().length === 0}
            onClick={() => void onRun(prompt.trim())}
            className="focus-ring inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-sky-500 to-violet-500 px-3 py-1.5 text-[11.5px] font-semibold text-white disabled:opacity-40"
          >
            {busy ? <IconSpinner className="h-3.5 w-3.5" /> : <IconTerminal className="h-3.5 w-3.5" />}
            실행 요청
          </button>
        </div>
      </div>
    </div>
  );
}

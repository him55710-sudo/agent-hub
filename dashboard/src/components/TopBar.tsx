"use client";

import { POLL_CHOICES } from "@/lib/constants";
import type { StatusResponse } from "@/lib/types";
import { cn, Dot, IconExternal, IconRefresh, IconSpinner, TimeAgo } from "./ui";

type Props = {
  localMode: boolean;
  status: StatusResponse | null;
  lastUpdated: Date | null;
  autoRefresh: boolean;
  pollMs: number;
  loading: boolean;
  pendingCount: number;
  onChangePoll: (ms: number) => void;
  onToggleAuto: () => void;
  onRefresh: () => void;
};

function IntegrationPill({
  label,
  configured,
  detail,
  href,
}: {
  label: string;
  configured: boolean;
  detail: string;
  href?: string;
}) {
  const content = (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors",
        configured
          ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-200"
          : "border-slate-700 bg-slate-800/60 text-slate-400",
        href && "hover:border-slate-500",
      )}
      title={detail}
    >
      <Dot className={configured ? "bg-emerald-400" : "bg-slate-500"} />
      {label}
      {href ? <IconExternal className="h-3 w-3 opacity-70" /> : null}
    </span>
  );

  if (href) {
    return (
      <a href={href} target="_blank" rel="noreferrer noopener" className="focus-ring rounded-full">
        {content}
      </a>
    );
  }
  return content;
}

export default function TopBar({
  localMode,
  status,
  lastUpdated,
  autoRefresh,
  pollMs,
  loading,
  pendingCount,
  onChangePoll,
  onToggleAuto,
  onRefresh,
}: Props) {
  const notionOn = Boolean(status?.notion.configured);
  const pokeOn = Boolean(status?.poke.configured);
  const githubOn = Boolean(status?.github.configured);

  return (
    <header className="flex shrink-0 flex-wrap items-center gap-3 border-b border-slate-800/80 bg-slate-950/70 px-4 py-2.5 backdrop-blur">
      <div className="flex min-w-0 items-center gap-2.5">
        <div className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-sky-500 to-violet-600 text-[13px] font-black text-white shadow-lg shadow-sky-900/30">
          AH
        </div>
        <div className="min-w-0">
          <h1 className="truncate text-[15px] font-semibold tracking-tight text-slate-50">
            {localMode ? "Agent Hub" : "agent-hub 관제"}
          </h1>
          <p className="truncate text-[11px] text-slate-500">
            {localMode ? "업무 메모와 승인 기록" : "7-에이전트 커맨드 센터 · 라운드테이블 · 승인 게이트 · Codex 러너"}
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {localMode ? (
          <IntegrationPill label="이 PC에 저장" configured detail="작성한 기록과 Codex 결과를 이 PC에 저장합니다" />
        ) : <>
        <IntegrationPill
          label="Notion"
          configured={notionOn}
          detail={status?.notion.hint ?? "상태 확인 중"}
          href={status?.notion.roundtableUrl}
        />
        <IntegrationPill
          label="GitHub"
          configured={githubOn}
          detail={status?.github.hint ?? "상태 확인 중"}
          href={status?.github.repoUrl}
        />
        <IntegrationPill
          label="Poke"
          configured={pokeOn}
          detail={status?.poke.hint ?? "상태 확인 중"}
        />
        </>}
        {pendingCount > 0 ? (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/40 bg-amber-500/15 px-2.5 py-1 text-[11px] font-semibold text-amber-200">
            <span className="h-1.5 w-1.5 animate-pulse-soft rounded-full bg-amber-300" />
            승인 대기 {pendingCount}
          </span>
        ) : null}
      </div>

      <div className="ml-auto flex items-center gap-2">
        {!localMode ? <div className="flex items-center gap-1 rounded-xl border border-slate-800 bg-slate-900/70 p-0.5">
          <button
            type="button"
            onClick={onToggleAuto}
            className={cn(
              "focus-ring rounded-lg px-2 py-1 text-[11px] font-medium transition-colors",
              autoRefresh ? "bg-sky-500/15 text-sky-200" : "text-slate-400 hover:text-slate-200",
            )}
            title={autoRefresh ? "자동 새로고침 끄기" : "자동 새로고침 켜기"}
          >
            {autoRefresh ? "자동" : "수동"}
          </button>
          {POLL_CHOICES.map((choice) => (
            <button
              key={choice.ms}
              type="button"
              onClick={() => onChangePoll(choice.ms)}
              className={cn(
                "focus-ring rounded-lg px-1.5 py-1 text-[11px] font-medium transition-colors",
                autoRefresh && pollMs === choice.ms
                  ? "bg-slate-700/80 text-slate-100"
                  : "text-slate-500 hover:text-slate-300",
              )}
              title={`${choice.label}마다 새로고침`}
            >
              {choice.label}
            </button>
          ))}
        </div> : null}

        {!localMode ? <span className="hidden font-mono text-[10px] text-slate-500 sm:inline">
          {lastUpdated ? <TimeAgo iso={lastUpdated.toISOString()} /> : "—"}
        </span> : null}

        <button
          type="button"
          onClick={onRefresh}
          disabled={loading}
          className="focus-ring inline-flex items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-900/70 px-2.5 py-1.5 text-[11px] font-medium text-slate-300 transition-colors hover:border-slate-600 hover:text-slate-100 disabled:opacity-50"
        >
          {loading ? <IconSpinner className="h-3.5 w-3.5" /> : <IconRefresh className="h-3.5 w-3.5" />}
          새로고침
        </button>

        {localMode ? (
          <>
            <a href="/team" className="focus-ring rounded-lg px-2 py-1.5 text-xs font-medium text-sky-200 hover:bg-slate-800">
              팀 메시지·현황
            </a>
            <a href="/api/roundtable/backup" download className="focus-ring rounded-lg px-2 py-1.5 text-xs font-medium text-sky-300 hover:bg-slate-800">
              기록 백업
            </a>
            <a href="/guide" className="focus-ring rounded-lg px-2 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-800">
              사용 안내
            </a>
          </>
        ) : null}
        {!localMode && status?.notion.roundtableUrl ? (
          <a
            href={status.notion.roundtableUrl}
            target="_blank"
            rel="noreferrer noopener"
            className="focus-ring hidden items-center gap-1 rounded-xl border border-slate-800 bg-slate-900/70 px-2.5 py-1.5 text-[11px] font-medium text-slate-300 transition-colors hover:border-slate-600 hover:text-slate-100 md:inline-flex"
          >
            노션
            <IconExternal />
          </a>
        ) : null}
        {!localMode && status?.github.repoUrl ? (
          <a
            href={status.github.repoUrl}
            target="_blank"
            rel="noreferrer noopener"
            className="focus-ring hidden items-center gap-1 rounded-xl border border-slate-800 bg-slate-900/70 px-2.5 py-1.5 text-[11px] font-medium text-slate-300 transition-colors hover:border-slate-600 hover:text-slate-100 md:inline-flex"
          >
            저장소
            <IconExternal />
          </a>
        ) : null}
      </div>
    </header>
  );
}

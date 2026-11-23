"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { RtMessage } from "@/lib/types";
import {
  AgentBadge,
  Chip,
  cn,
  EmptyState,
  IconExternal,
  IconSpinner,
  Panel,
  RichText,
  StatusPill,
} from "./ui";

type Props = {
  messages: RtMessage[];
  loading: boolean;
  error: string | null;
  maxRt: string | null;
  truncated: boolean;
  total: number;
  autoRefresh: boolean;
  roundtableUrl: string;
  onRetry: () => void;
};

const OWNER_NAMES = new Set(["오너", "Owner", "System"]);

function MessageCard({
  message,
  expanded,
  onToggle,
}: {
  message: RtMessage;
  expanded: boolean;
  onToggle: () => void;
}) {
  const isOwner = OWNER_NAMES.has(message.from);
  const isWaiting = message.statusKey === "오너승인대기";
  const longBody = message.body.length > 260 || message.body.split("\n").length > 4;

  return (
    <article
      className={cn(
        "group animate-fade-in rounded-xl border px-3 py-2.5 transition-colors",
        isOwner
          ? "border-emerald-500/25 bg-emerald-500/[0.05] hover:border-emerald-500/40"
          : "border-slate-800/70 bg-slate-900/40 hover:border-slate-700/90",
        isWaiting && "border-amber-500/30 bg-amber-500/[0.04]",
      )}
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="font-mono text-[11px] font-semibold text-slate-400">{message.rtId}</span>
        <AgentBadge name={message.from} />
        <span className="text-[11px] text-slate-600">→</span>
        {message.to.slice(0, 4).map((to) => (
          <AgentBadge key={`${message.rtId}-${to}`} name={to} />
        ))}
        {message.to.length > 4 ? (
          <span className="text-[11px] text-slate-500">+{message.to.length - 4}</span>
        ) : null}
        <StatusPill status={message.status} statusKey={message.statusKey} />
        {message.relayedBy ? (
          <Chip className="border-slate-700 bg-slate-800/60 text-slate-400">
            대행 {message.relayedBy}
          </Chip>
        ) : null}
        <span className="ml-auto shrink-0 font-mono text-[10px] text-slate-500">{message.at}</span>
      </div>

      <RichText
        text={message.body}
        className={cn(
          "mt-1.5 text-[12.5px] leading-relaxed text-slate-300",
          longBody && !expanded && "line-clamp-4",
        )}
      />

      {longBody ? (
        <button
          type="button"
          onClick={onToggle}
          className="focus-ring mt-1 rounded text-[11px] font-medium text-sky-400/90 hover:text-sky-300"
        >
          {expanded ? "접기" : "더 보기"}
        </button>
      ) : null}

      {message.links.length > 0 && expanded ? (
        <ul className="mt-2 space-y-1 border-t border-slate-800/70 pt-2">
          {message.links.map((link) => (
            <li key={link.url}>
              <a
                href={link.url}
                target="_blank"
                rel="noreferrer noopener"
                className="inline-flex max-w-full items-center gap-1 text-[11px] text-sky-300 hover:text-sky-200"
              >
                <IconExternal className="h-3 w-3 shrink-0" />
                <span className="truncate">{link.label}</span>
              </a>
            </li>
          ))}
        </ul>
      ) : null}

      {message.thread || message.next ? (
        <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10.5px] text-slate-500">
          {message.thread ? <span className="font-mono">↳ {message.thread}</span> : null}
          {message.next ? (
            <span className="truncate">
              다음: <span className="text-slate-400">{message.next}</span>
            </span>
          ) : null}
        </div>
      ) : null}
    </article>
  );
}

export default function RoundtablePanel({
  messages,
  loading,
  error,
  maxRt,
  truncated,
  total,
  autoRefresh,
  roundtableUrl,
  onRetry,
}: Props) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);
  const lastCount = useRef(0);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});

  const toggle = (rtId: string) =>
    setExpanded((prev) => ({ ...prev, [rtId]: !prev[rtId] }));

  useLayoutEffect(() => {
    const node = scrollRef.current;
    if (!node) return;
    if (messages.length !== lastCount.current) {
      if (stickToBottom.current) node.scrollTop = node.scrollHeight;
      lastCount.current = messages.length;
    }
  }, [messages]);

  useEffect(() => {
    const node = scrollRef.current;
    if (!node) return;
    const onScroll = () => {
      const distance = node.scrollHeight - node.scrollTop - node.clientHeight;
      stickToBottom.current = distance < 140;
    };
    node.addEventListener("scroll", onScroll, { passive: true });
    return () => node.removeEventListener("scroll", onScroll);
  }, []);

  const scrollToBottom = () => {
    const node = scrollRef.current;
    if (node) node.scrollTo({ top: node.scrollHeight, behavior: "smooth" });
  };

  return (
    <Panel
      className="min-h-0 flex-1"
      title={
        <span className="flex items-center gap-2">
          라운드테이블
          <span className="font-mono text-[10px] font-normal text-slate-500">
            {maxRt ?? "—"} · {total}건
          </span>
        </span>
      }
      subtitle="노션 「💬 에이전트 라운드테이블」 append-only 대화 로그"
      actions={
        <>
          <span
            className={cn(
              "chip",
              autoRefresh
                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-200"
                : "border-slate-700 bg-slate-800/60 text-slate-400",
            )}
          >
            <span
              className={cn(
                "h-1.5 w-1.5 rounded-full",
                autoRefresh ? "animate-pulse-soft bg-emerald-400" : "bg-slate-500",
              )}
            />
            {autoRefresh ? "LIVE" : "정지"}
          </span>
          <a
            href={roundtableUrl}
            target="_blank"
            rel="noreferrer noopener"
            className="focus-ring rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
            title="노션에서 열기"
          >
            <IconExternal />
          </a>
        </>
      }
      bodyClassName="flex min-h-0 flex-col"
    >
      {error ? (
        <div className="m-3 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2.5">
          <p className="text-[12px] font-medium text-rose-200">라운드테이블을 읽지 못했습니다</p>
          <p className="mt-1 break-words text-[11px] leading-relaxed text-rose-200/70">{error}</p>
          <button
            type="button"
            onClick={onRetry}
            className="focus-ring mt-2 rounded-lg border border-rose-400/40 px-2 py-1 text-[11px] font-medium text-rose-100 hover:bg-rose-500/20"
          >
            다시 시도
          </button>
        </div>
      ) : null}

      <div ref={scrollRef} className="min-h-0 flex-1 space-y-2 overflow-y-auto px-3 py-3">
        {messages.length === 0 && !error ? (
          loading ? (
            <div className="flex h-full items-center justify-center gap-2 text-[12px] text-slate-500">
              <IconSpinner /> 라운드테이블을 불러오는 중…
            </div>
          ) : (
            <EmptyState
              title="아직 메시지가 없습니다"
              hint="아래 컴포저에서 첫 지시를 보내면 RT-0001 로 기록됩니다."
            />
          )
        ) : null}

        {truncated ? (
          <p className="pb-1 text-center text-[10px] text-slate-600">
            최근 {messages.length}건만 표시 중 · 전체 {total}건은 노션에서 확인
          </p>
        ) : null}

        {messages.map((message) => (
          <MessageCard
            key={message.blockId || message.rtId}
            message={message}
            expanded={Boolean(expanded[message.rtId])}
            onToggle={() => toggle(message.rtId)}
          />
        ))}
      </div>

      <div className="flex shrink-0 items-center justify-between border-t border-slate-800/70 px-3 py-1.5">
        <span className="text-[10px] text-slate-600">
          새 메시지는 자동으로 아래에 쌓입니다 · 위로 올리면 자동 스크롤이 멈춥니다
        </span>
        <button
          type="button"
          onClick={scrollToBottom}
          className="focus-ring rounded px-1.5 py-0.5 text-[10px] font-medium text-slate-500 hover:text-slate-300"
        >
          맨 아래로 ↓
        </button>
      </div>
    </Panel>
  );
}

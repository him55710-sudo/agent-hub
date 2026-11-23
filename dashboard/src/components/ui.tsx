"use client";

import { useEffect, useState, type ReactNode } from "react";
import { AGENT_BADGE, STATUS_STYLES } from "@/lib/agents";

export function cn(...values: Array<string | false | null | undefined>): string {
  return values.filter(Boolean).join(" ");
}

/* ───────────────────────────── 아이콘 ───────────────────────────── */

type IconProps = { className?: string };

export function IconRefresh({ className = "h-4 w-4" }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className={className} aria-hidden>
      <path d="M20 11a8 8 0 1 0-2.6 6" strokeLinecap="round" />
      <path d="M20 5v6h-6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function IconExternal({ className = "h-3.5 w-3.5" }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className={className} aria-hidden>
      <path d="M14 5h5v5" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M19 5l-8 8" strokeLinecap="round" />
      <path d="M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4" strokeLinecap="round" />
    </svg>
  );
}

export function IconSend({ className = "h-4 w-4" }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className={className} aria-hidden>
      <path d="M4 12l16-8-6 16-3-7-7-1z" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function IconTerminal({ className = "h-4 w-4" }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className={className} aria-hidden>
      <rect x="3" y="4" width="18" height="16" rx="2.5" />
      <path d="M7 9l3 3-3 3M13 15h4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function IconCheck({ className = "h-4 w-4" }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className={className} aria-hidden>
      <path d="M5 12.5l4.5 4.5L19 7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function IconX({ className = "h-4 w-4" }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className={className} aria-hidden>
      <path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" />
    </svg>
  );
}

export function IconSpinner({ className = "h-4 w-4" }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={cn("animate-spin", className)} aria-hidden>
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity="0.25" strokeWidth="2.5" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
    </svg>
  );
}

/* ───────────────────────────── 기본 조각 ───────────────────────────── */

export function Panel({
  title,
  subtitle,
  actions,
  children,
  className,
  bodyClassName,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  return (
    <section className={cn("panel", className)}>
      <header className="panel-head">
        <div className="min-w-0">
          <h2 className="truncate text-sm font-semibold tracking-tight text-slate-100">{title}</h2>
          {subtitle ? (
            <p className="mt-0.5 truncate text-[11px] text-slate-500">{subtitle}</p>
          ) : null}
        </div>
        {actions ? <div className="flex shrink-0 items-center gap-1.5">{actions}</div> : null}
      </header>
      <div className={cn("min-h-0 flex-1", bodyClassName)}>{children}</div>
    </section>
  );
}

export function Dot({
  className = "bg-slate-500",
  pulse = false,
}: {
  className?: string;
  pulse?: boolean;
}) {
  return (
    <span className="relative inline-flex h-2 w-2 shrink-0">
      <span className={cn("absolute inset-0 rounded-full", className, pulse && "animate-pulse-soft")} />
    </span>
  );
}

export function Chip({
  children,
  className,
  title,
}: {
  children: ReactNode;
  className?: string;
  title?: string;
}) {
  return (
    <span className={cn("chip", className)} title={title}>
      {children}
    </span>
  );
}

export function AgentBadge({ name }: { name: string }) {
  const style = AGENT_BADGE[name] ?? "border-slate-600/50 bg-slate-800/40 text-slate-300";
  return <Chip className={style}>{name}</Chip>;
}

export function StatusPill({ status, statusKey }: { status: string; statusKey: string }) {
  const style = STATUS_STYLES[statusKey] ?? STATUS_STYLES["기타"];
  return (
    <Chip className={style.cls} title={status}>
      <span className={cn("h-1.5 w-1.5 rounded-full", style.dot)} />
      {statusKey === "기타" ? status || "기타" : statusKey}
    </Chip>
  );
}

/* ───────────────────────────── 본문 렌더러 ───────────────────────────── */

const LINK_PATTERN = /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<>"'()[\]]+)/g;

function linkify(line: string, keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  let lastIndex = 0;
  let index = 0;

  for (const match of line.matchAll(LINK_PATTERN)) {
    const at = match.index ?? 0;
    if (at > lastIndex) {
      nodes.push(<span key={`${keyPrefix}-t${index++}`}>{line.slice(lastIndex, at)}</span>);
    }
    const rawUrl = match[3] ? match[3].replace(/[).,;:]+$/, "") : (match[2] ?? "");
    const label = match[1] ?? rawUrl;
    nodes.push(
      <a
        key={`${keyPrefix}-a${index++}`}
        href={rawUrl}
        target="_blank"
        rel="noreferrer noopener"
        className="text-sky-300 underline decoration-sky-500/40 underline-offset-2 hover:text-sky-200"
      >
        {label}
      </a>,
    );
    lastIndex = at + match[0].length;
  }

  if (lastIndex < line.length) {
    nodes.push(<span key={`${keyPrefix}-t${index++}`}>{line.slice(lastIndex)}</span>);
  }
  return nodes;
}

export function RichText({
  text,
  className,
  maxLines,
}: {
  text: string;
  className?: string;
  maxLines?: number;
}) {
  const lines = text.split("\n");
  return (
    <div className={className} style={maxLines ? { WebkitLineClamp: maxLines } : undefined}>
      {lines.map((line, i) => (
        <p key={i} className={cn("whitespace-pre-wrap break-words", i > 0 && "mt-1")}>
          {line.length > 0 ? linkify(line, `l${i}`) : "\u00A0"}
        </p>
      ))}
    </div>
  );
}

/* ───────────────────────────── 시간 ───────────────────────────── */

function absolute(iso: string): string {
  if (!iso) return "-";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat("ko-KR", {
    timeZone: "Asia/Seoul",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date);
}

function relative(iso: string): string {
  if (!iso) return "-";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const diffSec = Math.round((Date.now() - date.getTime()) / 1000);
  if (diffSec < 45) return "방금";
  if (diffSec < 3600) return `${Math.round(diffSec / 60)}분 전`;
  if (diffSec < 86400) return `${Math.round(diffSec / 3600)}시간 전`;
  if (diffSec < 86400 * 30) return `${Math.round(diffSec / 86400)}일 전`;
  return absolute(iso);
}

export function TimeAgo({ iso, className }: { iso: string; className?: string }) {
  const [label, setLabel] = useState(() => absolute(iso));

  useEffect(() => {
    const update = () => setLabel(relative(iso));
    update();
    const timer = setInterval(update, 30_000);
    return () => clearInterval(timer);
  }, [iso]);

  return (
    <span className={className} title={iso}>
      {label}
    </span>
  );
}

export function EmptyState({
  title,
  hint,
  action,
}: {
  title: string;
  hint?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2 px-6 py-10 text-center">
      <p className="text-sm font-medium text-slate-300">{title}</p>
      {hint ? <p className="max-w-sm text-xs leading-relaxed text-slate-500">{hint}</p> : null}
      {action}
    </div>
  );
}

"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { MAX_ITEMS, TEAM_DRAFT_KEY } from "@/lib/constants";
import { AGENTS } from "@/lib/agents";
import { teamMailUrl } from "@/lib/team-channels";
import type { DispatchTarget, DispatchType, StatusResponse } from "@/lib/types";
import { cn, IconSend, IconSpinner, IconTerminal } from "./ui";

type Props = {
  localMode: boolean;
  codexReady: boolean;
  status: StatusResponse | null;
  busy: boolean;
  onSend: (payload: {
    target: DispatchTarget;
    type: DispatchType;
    message: string;
    priority: string;
  }) => Promise<boolean>;
};

const TARGETS: { value: DispatchTarget; label: string; hint: string }[] = [
  { value: "ALL", label: "ALL", hint: "전원 (라운드테이블 기록 + Poke 깨우기)" },
  { value: "Cue", label: "Cue", hint: "수장 Cue — 배분·라우팅·최종 판정" },
  { value: "Pickle", label: "Pickle", hint: "Pickle — 독립 검수·승인 카드·제출" },
  { value: "Dot", label: "Dot", hint: "Dot — 코드·문서 제작" },
  { value: "Vooy", label: "Vooy", hint: "Vooy — 규정·팩트체크" },
  { value: "Instinct", label: "Instinct", hint: "Instinct — 신규 기회 포착" },
  { value: "Poke", label: "Poke", hint: "Poke Inbound API · Telegram" },
  { value: "Codex", label: "Codex (Windows)", hint: "Windows PC 로컬 Codex 실행" },
];

const TYPES: DispatchType[] = ["지시", "토론", "승인", "Codex 실행"];
const PRIORITIES = ["보통", "높음", "낮음"];

const TEMPLATES: { label: string; target: DispatchTarget; type: DispatchType; text: string }[] = [
  {
    label: "상태 보고 요청",
    target: "Cue",
    type: "지시",
    text: "지금 열린 스레드 기준으로 각자 담당 트랙 진행률을 3줄로 보고하고, 막힌 항목은 Cue 가 재배분해 주세요.",
  },
  {
    label: "승인 카드 정리",
    target: "Pickle",
    type: "지시",
    text: "오너 승인이 필요한 항목을 4게이트(대외 제출·결제·계정/보안·OTP) 별로 묶어 승인 카드로 올려 주세요.",
  },
  {
    label: "Codex 점검 실행",
    target: "Codex",
    type: "Codex 실행",
    text: "저장소 상태를 점검하고 npm run build 가 통과하는지 확인한 뒤 결과를 라운드테이블에 남겨 주세요.",
  },
];

const LOCAL_LABELS: Record<DispatchType, string> = {
  지시: "메모",
  토론: "검토",
  승인: "승인 요청",
  "Codex 실행": "Codex 위임",
};

const LOCAL_TEMPLATES: typeof TEMPLATES = [
  { label: "오늘 할 일", target: "ALL", type: "지시", text: "할 일\n- \n완료 기준\n- " },
  { label: "승인 카드", target: "Pickle", type: "승인", text: "검토할 안건\n\n필요한 이유\n\n확인할 근거\n" },
  { label: "Codex 작업", target: "Cue", type: "Codex 실행", text: "작업 목표\n\n검토 범위\n\n원하는 결과\n" },
];

export default function Composer({ localMode, codexReady, status, busy, onSend }: Props) {
  const [target, setTarget] = useState<DispatchTarget>("ALL");
  const [type, setType] = useState<DispatchType>("지시");
  const [priority, setPriority] = useState("보통");
  const [message, setMessage] = useState("");
  const [pokeBusy, setPokeBusy] = useState(false);
  const [pokeResult, setPokeResult] = useState("");
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const delegation = localMode && type === "Codex 실행";
  const mailUrl = localMode && (type === "지시" || type === "토론") && message.trim()
    ? teamMailUrl(target, message, priority)
    : undefined;
  const canSendPoke = Boolean(mailUrl && target === "Poke" && status?.poke.configured);

  useEffect(() => {
    if (!localMode) return;
    const payload = window.sessionStorage.getItem(TEAM_DRAFT_KEY);
    if (!payload) return;
    window.sessionStorage.removeItem(TEAM_DRAFT_KEY);
    try {
      const draft = JSON.parse(payload) as { target?: string; message?: string };
      if (typeof draft.message !== "string") return;
      setTarget(AGENTS.find((agent) => agent.key === draft.target)?.key ?? "Cue");
      setType("Codex 실행");
      setMessage(draft.message.slice(0, MAX_ITEMS.dispatchMessage));
      textareaRef.current?.focus();
    } catch { /* Ignore a malformed draft. */ }
  }, [localMode]);

  const fanout = useMemo(() => {
    if (localMode) return [];
    const channels: { label: string; on: boolean; detail: string }[] = [];
    channels.push({
      label: "라운드테이블",
      on: Boolean(status?.notion.configured),
      detail: status?.notion.configured ? "RT 기록" : "NOTION_TOKEN 없음",
    });
    const wantsPoke = target === "Poke" || target === "ALL";
    channels.push({
      label: "Poke",
      on: wantsPoke && Boolean(status?.poke.configured),
      detail: !wantsPoke
        ? "대상 아님"
        : status?.poke.configured
          ? "계정에 설정된 메신저로 전송"
          : "POKE_API_KEY 없음",
    });
    const wantsCodex = target === "Codex" || type === "Codex 실행";
    channels.push({
      label: "Codex",
      on: wantsCodex && Boolean(status?.github.configured),
      detail: !wantsCodex
        ? "대상 아님"
        : status?.github.configured
          ? "workflow_dispatch"
          : "GITHUB_TOKEN 없음",
    });
    return channels;
  }, [localMode, status, target, type]);

  const submit = async () => {
    if (!message.trim() || busy || (delegation && !codexReady)) return;
    const ok = await onSend({ target, type, message: message.trim(), priority });
    if (ok) {
      setMessage("");
      textareaRef.current?.focus();
    }
  };

  const sendPoke = async () => {
    if (!canSendPoke || pokeBusy) return;
    setPokeBusy(true);
    setPokeResult("");
    try {
      const response = await fetch("/api/team-feed/poke", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: message.trim() }),
      });
      const result = await response.json();
      setPokeResult(response.ok ? result.message : result.error ?? "Poke API 요청이 실패했습니다.");
    } catch {
      setPokeResult("Poke API 요청 결과를 확인하지 못했습니다.");
    } finally {
      setPokeBusy(false);
    }
  };

  return (
    <div className="shrink-0 border-t border-slate-800/80 bg-slate-950/40 px-3 py-2.5">
      <div className="flex flex-wrap items-center gap-1">
        <span className="mr-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
          {localMode ? "관련 역할" : "대상"}
        </span>
        {TARGETS.filter((item) => !localMode || item.value !== "Codex").map((item) => (
          <button
            key={item.value}
            type="button"
            title={localMode ? undefined : item.hint}
            aria-pressed={target === item.value}
            onClick={() => setTarget(item.value)}
            className={cn(
              "focus-ring inline-flex items-center gap-1 rounded-lg border font-medium transition-colors",
              localMode ? "px-2 py-1 text-xs" : "px-1.5 py-0.5 text-[11px]",
              target === item.value
                ? "border-sky-500/50 bg-sky-500/15 text-sky-100"
                : "border-slate-800 bg-slate-900/60 text-slate-400 hover:border-slate-700 hover:text-slate-200",
            )}
          >
            {item.value === "Codex" ? <IconTerminal className="h-3 w-3" /> : null}
            {localMode && item.value === "ALL" ? "전체" : item.label}
          </button>
        ))}
      </div>

      <div className="mt-1 flex flex-wrap items-center gap-1">
        <span className="mr-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
          유형
        </span>
        {TYPES.map((item) => (
          <button
            key={item}
            type="button"
            aria-pressed={type === item}
            onClick={() => {
              setType(item);
              if (localMode && item === "Codex 실행" && target === "ALL") setTarget("Cue");
            }}
            className={cn(
              "focus-ring rounded-lg border font-medium transition-colors",
              localMode ? "px-2 py-1 text-xs" : "px-1.5 py-0.5 text-[11px]",
              type === item
                ? "border-violet-500/50 bg-violet-500/15 text-violet-100"
                : "border-slate-800 bg-slate-900/60 text-slate-400 hover:border-slate-700 hover:text-slate-200",
            )}
          >
            {localMode ? LOCAL_LABELS[item] : item}
          </button>
        ))}
        {localMode ? null : <span className="ml-auto text-[10px] text-slate-600">
          유형 「Codex 실행」이나 대상 「Codex」를 고르면 오너 PC 에서 codex-runner.yml 이 돌아갑니다
        </span>}
      </div>

      {delegation ? <p className="mt-2 text-xs text-slate-400">
        {codexReady ? (target === "ALL" ? "6개 역할이 순서대로 실행됩니다. 결과는 작업 기록에 자동 저장됩니다." : `${target} 역할에 맡기고 결과를 자동 기록합니다.`) : "오른쪽 Codex 연결과 사용량 상태를 먼저 확인하세요."}
      </p> : null}

      <div className="mt-2 rounded-xl border border-slate-800 bg-slate-900/60 focus-within:border-sky-600/60">
        <textarea
          ref={textareaRef}
          value={message}
          onChange={(event) => setMessage(event.target.value.slice(0, MAX_ITEMS.dispatchMessage))}
          onKeyDown={(event) => {
            if (!event.nativeEvent.isComposing && (event.metaKey || event.ctrlKey) && event.key === "Enter") {
              event.preventDefault();
              void submit();
            }
          }}
          rows={2}
          aria-label={localMode ? "기록 내용" : "보낼 명령"}
          placeholder={localMode ? "할 일이나 검토할 내용을 적어 주세요." : "오너 명령을 입력하세요."}
          className={cn(
            "block max-h-40 min-h-[52px] w-full resize-y bg-transparent px-3 py-2.5 leading-relaxed text-slate-100 focus:outline-none",
            localMode ? "text-sm placeholder:text-slate-400" : "text-[12.5px] placeholder:text-slate-600",
          )}
        />

        <div className="flex flex-wrap items-center gap-1.5 border-t border-slate-800/70 px-2 py-1.5">
          <div className="flex items-center gap-1">
            {PRIORITIES.map((item) => (
              <button
                key={item}
                type="button"
                aria-pressed={priority === item}
                onClick={() => setPriority(item)}
                className={cn(
                  "focus-ring rounded px-1.5 py-0.5 text-[10.5px] font-medium transition-colors",
                  priority === item
                    ? "bg-slate-700 text-slate-100"
                    : "text-slate-500 hover:text-slate-300",
                )}
              >
                {item}
              </button>
            ))}
          </div>

          {localMode ? null : <span className="h-3.5 w-px bg-slate-800" />}

          <div className="flex flex-wrap items-center gap-1">
            {fanout.map((channel) => (
              <span
                key={channel.label}
                title={channel.detail}
                className={cn(
                  "inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium",
                  channel.on ? "bg-emerald-500/10 text-emerald-300" : "bg-slate-800/60 text-slate-500",
                )}
              >
                <span
                  className={cn(
                    "h-1 w-1 rounded-full",
                    channel.on ? "bg-emerald-400" : "bg-slate-600",
                  )}
                />
                {channel.label}
              </span>
            ))}
          </div>

          <span className="ml-auto hidden text-[10px] text-slate-600 md:inline">
            {delegation ? "Ctrl + Enter로 위임" : localMode ? "Ctrl + Enter로 저장" : "⌘/Ctrl + Enter 로 발송"} · {message.length}/{MAX_ITEMS.dispatchMessage}
          </span>

          {mailUrl ? <a
            href={mailUrl}
            target="_blank"
            rel="noreferrer"
            className="focus-ring rounded-lg border border-sky-500/30 px-3 py-2 text-sm font-medium text-sky-200"
          >Gmail 작성 ↗</a> : null}

          {canSendPoke ? <button
            type="button"
            disabled={pokeBusy}
            onClick={() => void sendPoke()}
            className="focus-ring rounded-lg border border-orange-500/30 px-3 py-2 text-sm font-medium text-orange-200 disabled:opacity-50"
          >{pokeBusy ? "Poke 호출 중" : "Poke API 호출"}</button> : null}

          <button
            type="button"
            onClick={() => void submit()}
            disabled={busy || message.trim().length === 0 || (delegation && !codexReady)}
            className={cn(
              "focus-ring inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-sky-500 to-violet-500 font-semibold text-white shadow-lg shadow-sky-900/30 transition-opacity hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-40",
              localMode ? "px-4 py-2 text-sm" : "px-3 py-1.5 text-[11.5px]",
            )}
          >
            {busy ? <IconSpinner className="h-3.5 w-3.5" /> : <IconSend className="h-3.5 w-3.5" />}
            {delegation ? "작업 맡기기" : localMode ? "저장" : "발송"}
          </button>
        </div>
      </div>
      {target === "Poke" && pokeResult ? <p role="status" className="mt-2 text-xs text-slate-300">{pokeResult}</p> : null}

      <div className="mt-1.5 flex flex-wrap items-center gap-1">
        <span className="text-[10px] text-slate-600">빠른 입력</span>
        {(localMode ? LOCAL_TEMPLATES : TEMPLATES).map((template) => (
          <button
            key={template.label}
            type="button"
            onClick={() => {
              setTarget(template.target);
              setType(template.type);
              setMessage(template.text);
              textareaRef.current?.focus();
            }}
            className="focus-ring rounded border border-slate-800 bg-slate-900/50 px-1.5 py-0.5 text-[10px] text-slate-400 hover:border-slate-700 hover:text-slate-200"
          >
            {template.label}
          </button>
        ))}
      </div>
    </div>
  );
}

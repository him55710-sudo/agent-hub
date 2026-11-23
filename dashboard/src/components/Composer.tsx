"use client";

import { useMemo, useRef, useState } from "react";
import { MAX_ITEMS } from "@/lib/constants";
import type { DispatchTarget, DispatchType, StatusResponse } from "@/lib/types";
import { cn, IconSend, IconSpinner, IconTerminal } from "./ui";

type Props = {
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
  { value: "Muse", label: "Muse", hint: "Muse — 스토리·비주얼" },
  { value: "Poke", label: "Poke", hint: "오너 아이메시지 브리지 (깨우기)" },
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

export default function Composer({ status, busy, onSend }: Props) {
  const [target, setTarget] = useState<DispatchTarget>("ALL");
  const [type, setType] = useState<DispatchType>("지시");
  const [priority, setPriority] = useState("보통");
  const [message, setMessage] = useState("");
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const fanout = useMemo(() => {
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
          ? "아이메시지 전송"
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
  }, [status, target, type]);

  const submit = async () => {
    if (!message.trim() || busy) return;
    const ok = await onSend({ target, type, message: message.trim(), priority });
    if (ok) {
      setMessage("");
      textareaRef.current?.focus();
    }
  };

  return (
    <div className="shrink-0 border-t border-slate-800/80 bg-slate-950/40 px-3 py-2.5">
      <div className="flex flex-wrap items-center gap-1">
        <span className="mr-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
          대상
        </span>
        {TARGETS.map((item) => (
          <button
            key={item.value}
            type="button"
            title={item.hint}
            onClick={() => setTarget(item.value)}
            className={cn(
              "focus-ring inline-flex items-center gap-1 rounded-lg border px-1.5 py-0.5 text-[11px] font-medium transition-colors",
              target === item.value
                ? "border-sky-500/50 bg-sky-500/15 text-sky-100"
                : "border-slate-800 bg-slate-900/60 text-slate-400 hover:border-slate-700 hover:text-slate-200",
            )}
          >
            {item.value === "Codex" ? <IconTerminal className="h-3 w-3" /> : null}
            {item.label}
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
            onClick={() => setType(item)}
            className={cn(
              "focus-ring rounded-lg border px-1.5 py-0.5 text-[11px] font-medium transition-colors",
              type === item
                ? "border-violet-500/50 bg-violet-500/15 text-violet-100"
                : "border-slate-800 bg-slate-900/60 text-slate-400 hover:border-slate-700 hover:text-slate-200",
            )}
          >
            {item}
          </button>
        ))}
        <span className="ml-auto text-[10px] text-slate-600">
          유형 「Codex 실행」이나 대상 「Codex」를 고르면 오너 PC 에서 codex-runner.yml 이 돌아갑니다
        </span>
      </div>

      <div className="mt-2 rounded-xl border border-slate-800 bg-slate-900/60 focus-within:border-sky-600/60">
        <textarea
          ref={textareaRef}
          value={message}
          onChange={(event) => setMessage(event.target.value.slice(0, MAX_ITEMS.dispatchMessage))}
          onKeyDown={(event) => {
            if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
              event.preventDefault();
              void submit();
            }
          }}
          rows={2}
          placeholder="오너 명령을 입력하세요. 예) RT-0006 판정 마감을 오늘 23:36으로 고정하고 Vooy 공식 출처부터 받아 주세요."
          className="block max-h-40 min-h-[52px] w-full resize-y bg-transparent px-3 py-2.5 text-[12.5px] leading-relaxed text-slate-100 placeholder:text-slate-600 focus:outline-none"
        />

        <div className="flex flex-wrap items-center gap-1.5 border-t border-slate-800/70 px-2 py-1.5">
          <div className="flex items-center gap-1">
            {PRIORITIES.map((item) => (
              <button
                key={item}
                type="button"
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

          <span className="h-3.5 w-px bg-slate-800" />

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
            ⌘/Ctrl + Enter 로 발송 · {message.length}/{MAX_ITEMS.dispatchMessage}
          </span>

          <button
            type="button"
            onClick={() => void submit()}
            disabled={busy || message.trim().length === 0}
            className="focus-ring inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-sky-500 to-violet-500 px-3 py-1.5 text-[11.5px] font-semibold text-white shadow-lg shadow-sky-900/30 transition-opacity hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {busy ? <IconSpinner className="h-3.5 w-3.5" /> : <IconSend className="h-3.5 w-3.5" />}
            발송
          </button>
        </div>
      </div>

      <div className="mt-1.5 flex flex-wrap items-center gap-1">
        <span className="text-[10px] text-slate-600">빠른 입력</span>
        {TEMPLATES.map((template) => (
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

"use client";

import { useState } from "react";
import type { ApprovalDecision, ApprovalItem } from "@/lib/types";
import { cn, IconCheck, IconExternal, IconSpinner, IconX, Panel } from "./ui";

type Props = {
  localMode: boolean;
  items: ApprovalItem[];
  decisions: Record<string, ApprovalDecision>;
  busyRtId: string | null;
  onDecide: (rtId: string, decision: "APPROVED" | "REJECTED", title: string) => Promise<void>;
  className?: string;
};

export default function ApprovalQueue({ localMode, items, decisions, busyRtId, onDecide, className }: Props) {
  const [confirming, setConfirming] = useState<{
    rtId: string;
    decision: "APPROVED" | "REJECTED";
    title: string;
  } | null>(null);

  const decidedCount = Object.keys(decisions).length;

  return (
    <Panel
      className={className}
      title={
        <span className="flex items-center gap-2">
          오너 승인 큐
          <span
            className={cn(
              "chip",
              items.length > 0
                ? "border-amber-500/40 bg-amber-500/15 text-amber-200"
                : "border-slate-700 bg-slate-800/60 text-slate-500",
            )}
          >
            대기 {items.length}
          </span>
        </span>
      }
      subtitle="4게이트: 대외 제출·발송 / 결제·구매 / 계정·보안 / OTP·본인 인증"
      actions={
        decidedCount > 0 ? (
          <span className="chip border-slate-700 bg-slate-800/60 text-slate-400">
            기록됨 {decidedCount}
          </span>
        ) : null
      }
      bodyClassName="overflow-y-auto"
    >
      {items.length === 0 ? (
        <div className="flex h-full flex-col items-center justify-center gap-1 px-4 py-8 text-center">
          <p className="text-[12px] font-medium text-slate-300">대기 중인 승인 카드가 없습니다</p>
          {localMode ? (
            <p className="text-[11px] leading-relaxed text-slate-400">
              작성 칸에서 ‘승인 요청’을 골라 저장하면 여기에 표시됩니다.
            </p>
          ) : <p className="text-[11px] leading-relaxed text-slate-500">
            에이전트가 <span className="font-mono text-slate-400">오너승인대기</span> 로 올리면 여기에
            나타나고, 승인/반려가 라운드테이블에{" "}
            <span className="font-mono text-slate-400">[OWNER:APPROVED]</span> 로 기록됩니다.
          </p>}
        </div>
      ) : (
        <ul className="space-y-2 p-2.5">
          {items.map((item) => {
            const decision = decisions[item.rtId];
            const busy = busyRtId === item.rtId;
            const isConfirming = confirming?.rtId === item.rtId;

            return (
              <li
                key={item.rtId}
                className={cn(
                  "rounded-xl border p-2.5",
                  decision
                    ? "border-slate-800 bg-slate-900/40"
                    : "border-amber-500/25 bg-amber-500/[0.05]",
                )}
              >
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-mono text-[11px] font-semibold text-amber-200">
                    {item.rtId}
                  </span>
                  <span className="text-[10.5px] text-slate-500">
                    {item.from} → {item.to.join(", ")}
                  </span>
                  {decision ? (
                    <span
                      className={cn(
                        "chip ml-auto",
                        decision.decision === "APPROVED"
                          ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-200"
                          : "border-rose-500/30 bg-rose-500/10 text-rose-200",
                      )}
                    >
                      {decision.decision === "APPROVED" ? "승인됨" : "반려됨"}
                    </span>
                  ) : (
                    <span className="ml-auto font-mono text-[10px] text-slate-500">{item.at}</span>
                  )}
                </div>

                <p className="mt-1 line-clamp-2 text-[12px] leading-snug text-slate-200">
                  {item.title}
                </p>

                <div className="mt-1.5 flex flex-wrap items-center gap-1">
                  {item.gates.map((gate) => (
                    <span
                      key={gate}
                      className="chip border-slate-700 bg-slate-800/70 text-[10px] text-slate-300"
                    >
                      {gate}
                    </span>
                  ))}
                  {item.links.slice(0, 2).map((link) => (
                    <a
                      key={link.url}
                      href={link.url}
                      target="_blank"
                      rel="noreferrer noopener"
                      className="inline-flex items-center gap-0.5 rounded px-1 py-0.5 text-[10px] text-sky-300 hover:text-sky-200"
                    >
                      <IconExternal className="h-2.5 w-2.5" /> 근거
                    </a>
                  ))}
                </div>

                {!decision ? (
                  isConfirming ? (
                    <div className="mt-2 flex flex-wrap items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-950/60 px-2 py-1.5">
                      <span className="text-[10.5px] text-slate-300">
                        {confirming.decision === "APPROVED" ? "승인" : "반려"}을 라운드테이블에
                        기록할까요?
                      </span>
                      <div className="ml-auto flex items-center gap-1">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={async () => {
                            await onDecide(
                              confirming.rtId,
                              confirming.decision,
                              confirming.title,
                            );
                            setConfirming(null);
                          }}
                          className={cn(
                            "focus-ring inline-flex items-center gap-1 rounded-md px-2 py-1 text-[10.5px] font-semibold text-white disabled:opacity-50",
                            confirming.decision === "APPROVED"
                              ? "bg-emerald-600 hover:bg-emerald-500"
                              : "bg-rose-600 hover:bg-rose-500",
                          )}
                        >
                          {busy ? <IconSpinner className="h-3 w-3" /> : <IconCheck className="h-3 w-3" />}
                          확정
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirming(null)}
                          className="focus-ring rounded-md border border-slate-700 px-2 py-1 text-[10.5px] text-slate-400 hover:text-slate-200"
                        >
                          취소
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="mt-2 flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          setConfirming({ rtId: item.rtId, decision: "APPROVED", title: item.title })
                        }
                        className="focus-ring inline-flex items-center gap-1 rounded-md border border-emerald-500/40 bg-emerald-500/10 px-2 py-1 text-[10.5px] font-semibold text-emerald-200 hover:bg-emerald-500/20"
                      >
                        <IconCheck className="h-3 w-3" /> 승인
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setConfirming({ rtId: item.rtId, decision: "REJECTED", title: item.title })
                        }
                        className="focus-ring inline-flex items-center gap-1 rounded-md border border-rose-500/40 bg-rose-500/10 px-2 py-1 text-[10.5px] font-semibold text-rose-200 hover:bg-rose-500/20"
                      >
                        <IconX className="h-3 w-3" /> 반려
                      </button>
                      <span className="text-[10px] text-slate-600">{item.reason}</span>
                    </div>
                  )
                ) : (
                  <p className="mt-1.5 text-[10px] text-slate-500">
                    {decision.at} · {decision.byRtId} 로 기록
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}

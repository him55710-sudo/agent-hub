"use client";

import { AGENTS } from "@/lib/agents";
import type { StatusResponse } from "@/lib/types";
import { cn, Dot, Panel } from "./ui";

export default function AgentRoster({
  status,
  className,
}: {
  status: StatusResponse | null;
  className?: string;
}) {
  const onlineMap = new Map((status?.agents ?? []).map((agent) => [agent.key, agent]));

  return (
    <Panel
      className={className}
      title={
        <span className="flex items-center gap-2">
          7-에이전트 로스터
          <span className="font-mono text-[10px] font-normal text-slate-500">CHARTER v1.4</span>
        </span>
      }
      subtitle="역할 · 운반 채널 · 서버 설정 상태"
      actions={
        <span className="chip border-slate-700 bg-slate-800/60 text-slate-400">
          {status ? `${status.agents.filter((a) => a.online).length}/${status.agents.length} 연결` : "확인 중"}
        </span>
      }
      bodyClassName="max-h-[36vh] overflow-y-auto lg:max-h-[34vh]"
    >
      <ul className="divide-y divide-slate-800/60">
        {AGENTS.map((agent) => {
          const live = onlineMap.get(agent.key);
          const online = Boolean(live?.online);
          return (
            <li
              key={agent.key}
              className="flex items-center gap-2.5 px-3 py-2 transition-colors hover:bg-slate-800/25"
              title={live?.detail ?? "상태 확인 중"}
            >
              <Dot className={online ? agent.dot : "bg-slate-600"} pulse={online} />
              <span
                className={cn(
                  "inline-flex w-[66px] shrink-0 items-center justify-center rounded-md border px-1.5 py-0.5 text-[11px] font-semibold",
                  agent.badge,
                )}
              >
                {agent.name}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-[11.5px] font-medium text-slate-200">{agent.role}</p>
                <p className="truncate text-[10.5px] text-slate-500">{agent.transport}</p>
              </div>
              <span
                className={cn(
                  "chip shrink-0",
                  online
                    ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-200"
                    : "border-slate-700 bg-slate-800/50 text-slate-500",
                )}
              >
                {online ? "연결" : agent.dependsOn === "none" ? "경로 미정" : "대기"}
              </span>
            </li>
          );
        })}
      </ul>
      <p className="border-t border-slate-800/60 px-3 py-1.5 text-[10px] leading-relaxed text-slate-600">
        연결 표시는 서버 환경 변수 설정 여부만 봅니다. 토큰 값은 화면·응답에 나오지 않습니다.
      </p>
    </Panel>
  );
}

"use client";

import { useCallback, useEffect, useState } from "react";
import type { TeamFeed } from "@/lib/types";
import { AGENTS } from "@/lib/agents";
import { MAX_ITEMS, TEAM_DRAFT_KEY } from "@/lib/constants";
import { TEAM_CHANNELS, teamMailUrl } from "@/lib/team-channels";
import PokeConnection from "./PokeConnection";
import { AgentBadge, cn, RichText } from "./ui";

type State = { feed: TeamFeed; notion: { connected: boolean; syncing: boolean; detail: string | null }; dotChatUrl?: string };
type Section = "대화" | "작업" | "메일" | "연동";
const SECTIONS: Section[] = ["대화", "작업", "메일", "연동"];
const ROUND_TABLE = "https://app.notion.com/p/421f4aa1401481ffbb5ce9e412bdf442";
const TASKS_DATABASE = "https://app.notion.com/p/306f4aa14014800ea711eb98eddd2e39";

function dateLabel(at: string | null) {
  if (!at) return "가져온 기록 없음";
  const date = new Date(at);
  return Number.isNaN(date.getTime()) ? at : new Intl.DateTimeFormat("ko-KR", {
    dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Seoul",
  }).format(date);
}

export default function TeamDashboard({ authorization,initialSection="대화",embedded=false }: { authorization?: string; initialSection?:Section; embedded?:boolean }) {
  const [state, setState] = useState<State | null>(null);
  const [section, setSection] = useState<Section>(initialSection);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(authorization === "retry" ? "Notion 연결을 완료하지 못했습니다. 다시 시도해 주세요." : "");

  const refresh = useCallback(async (action?: "connect" | "refresh") => {
    if (action) { setBusy(true); setError(""); }
    try {
      const response = await fetch("/api/team-feed", action ? {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action }),
      } : { cache: "no-store" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "팀 기록을 불러오지 못했습니다.");
      if (result.authorizationUrl) window.location.assign(result.authorizationUrl);
      if (result.feed) setState(result);
    } catch (error) {
      setError(error instanceof Error ? error.message : "팀 기록을 불러오지 못했습니다.");
    } finally { if (action) setBusy(false); }
  }, []);

  useEffect(() => {
    void refresh();
    const timer = setInterval(() => { if (document.visibilityState === "visible") void refresh(); }, 30_000);
    return () => clearInterval(timer);
  }, [refresh]);

  const feed = state?.feed;
  const counts = { 대화: feed?.messages.length ?? 0, 작업: feed?.tasks.length ?? 0, 메일: feed?.mail.length ?? 0, 연동: TEAM_CHANNELS.length };
  function prepare(title: string, context: string, role: string, source: string) {
    const target = AGENTS.find((agent) => new RegExp(`\\b${agent.key}\\b`, "i").test(role))?.key ?? "Cue";
    const header = `작업 요청: ${title}\n원본: ${source}\n\n원하는 결과: [여기에 입력]\n\n참고 자료:\n`;
    window.sessionStorage.setItem(TEAM_DRAFT_KEY, JSON.stringify({ target, message: (header + context).slice(0, MAX_ITEMS.dispatchMessage) }));
    window.location.assign("/");
  }
  return (
    <section className={embedded?"embedded-team":"mx-auto max-w-5xl px-4 py-7 sm:px-8"}>
      {!embedded&&<a href="/" className="focus-ring rounded text-sm font-medium text-sky-300">← autoss</a>}
      <div className="mt-5 flex flex-wrap items-end justify-between gap-4">
        <div>
          {!embedded&&<h1 className="text-2xl font-semibold text-slate-50">팀 메시지·현황</h1>}
          <p className="mt-1 text-sm text-slate-400">
            {state?.notion.connected ? "Notion 인증 저장됨" : "Notion 가져온 기록"} · {dateLabel(feed?.notionAt ?? null)}
          </p>
        </div>
        <div className="flex gap-2">
          {state?.notion.connected ? <button type="button" disabled={busy || state.notion.syncing} onClick={() => void refresh("refresh")} className="focus-ring rounded-lg bg-sky-500/20 px-3 py-2 text-sm text-sky-100 disabled:opacity-50">{busy || state.notion.syncing ? "동기화 중" : "Notion 새로고침"}</button> : null}
          <button type="button" disabled={busy} onClick={() => void refresh("connect")} className="focus-ring rounded-lg border border-slate-600 px-3 py-2 text-sm text-slate-200 disabled:opacity-50">
            {busy && !state?.notion.connected ? "연결 준비 중" : state?.notion.connected ? "Notion 다시 연결" : "Notion 연결"}
          </button>
        </div>
      </div>
      {error || state?.notion.detail ? <p role="status" className="mt-3 text-sm text-amber-200">{state?.notion.detail || error}</p> : null}

      {!embedded&&<nav className="mt-6 flex gap-2" aria-label="팀 기록 종류">
        {SECTIONS.map((item) => <button type="button" key={item} aria-pressed={item === section} onClick={() => setSection(item)} className={cn("focus-ring rounded-lg px-3 py-2 text-sm", item === section ? "bg-sky-500/20 text-sky-100" : "bg-slate-900 text-slate-300")}>
          {item} <span className="ml-1 text-xs text-slate-400">{counts[item]}</span>
        </button>)}
      </nav>}

      {!state ? <p className="mt-5 text-sm text-slate-400">팀 기록을 불러오는 중입니다.</p> : null}
      {section === "대화" && state ? <section className="mt-4 space-y-2" aria-label="Notion 라운드테이블 대화">
        <a href={ROUND_TABLE} target="_blank" rel="noreferrer" className="inline-block pb-1 text-sm text-sky-300">Notion 라운드테이블 원본 열기 ↗</a>
        {[...state.feed.messages].reverse().map((message) => <article className="panel gap-2 p-3 sm:p-4" key={message.blockId}>
          <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-400">
            <span>{message.rtId}</span><AgentBadge name={message.from} /><span>→</span>
            {message.to.map((name) => <AgentBadge key={name} name={name} />)}
            <span>{message.status}</span><span className="ml-auto">{message.at}</span>
          </div>
          <RichText text={message.body} className="text-sm leading-relaxed text-slate-200" />
          {message.next ? <p className="text-xs text-slate-400">다음 단계 · {message.next}</p> : null}
          <button type="button" onClick={() => prepare(`Notion ${message.rtId} 검토`, message.body, message.to.join(" "), ROUND_TABLE)} className="focus-ring self-start rounded text-xs text-sky-300 hover:text-sky-100">Codex 위임 준비</button>
        </article>)}
        {counts.대화 === 0 ? <p className="text-sm text-slate-400">Notion 연결 후 에이전트 대화가 여기에 표시됩니다.</p> : null}
      </section> : null}
      {section === "작업" && state ? <section className="mt-4 grid gap-2 md:grid-cols-2" aria-label="Notion 팀 작업">
        {state.feed.tasks.map((task) => <article className="panel gap-2 p-4" key={task.url}>
          <a href={task.url} target="_blank" rel="noreferrer" className="focus-ring rounded text-sm font-semibold text-sky-200 hover:text-sky-100">{task.title} ↗</a>
          <p className="text-xs font-medium text-slate-300">{[task.state, task.deadline, task.mailStage && task.mailStage !== "해당 없음" ? `메일 ${task.mailStage}` : ""].filter(Boolean).join(" · ")}</p>
          {task.role ? <p className="text-xs leading-relaxed text-slate-400">담당 · {task.role}</p> : null}
          {task.next ? <p className="text-sm leading-relaxed text-slate-300">인계 · {task.next}</p> : null}
          <button type="button" onClick={() => prepare(task.title, [task.state, task.role, task.next].filter(Boolean).join("\n"), task.role, task.url)} className="focus-ring self-start rounded text-xs text-sky-300 hover:text-sky-100">Codex 위임 준비</button>
        </article>)}
        {counts.작업 === 0 ? <p className="text-sm text-slate-400">Notion 연결 후 팀 작업 현황이 여기에 표시됩니다.</p> : null}
      </section> : null}
      {section === "메일" && state ? <section className="mt-4 space-y-2" aria-label="Gmail에서 가져온 팀 메일">
        <p className="pb-1 text-sm text-slate-400">Gmail 가져온 기록 · {dateLabel(state.feed.mailAt)}. <a href="https://mail.google.com/" target="_blank" rel="noreferrer" className="text-sky-300">Gmail 열기 ↗</a></p>
        {state.feed.mail.map((mail) => <article className="panel gap-2 p-4" key={mail.id}>
          <a href={mail.url} target="_blank" rel="noreferrer" className="focus-ring rounded text-sm font-semibold text-sky-200">{mail.subject} ↗</a>
          <p className="text-xs text-slate-400">{mail.from} · {dateLabel(mail.at)}</p>
          <p className="text-sm text-slate-300">{mail.snippet}</p>
        </article>)}
      </section> : null}
      {section === "연동" ? <section className="mt-4 space-y-3" aria-label="에이전트 연동">
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-sky-300">
          <a href={ROUND_TABLE} target="_blank" rel="noreferrer">Notion 라운드테이블 ↗</a>
          <a href={TASKS_DATABASE} target="_blank" rel="noreferrer">Notion 작업 DB ↗</a>
        </div>
        <ul className="grid gap-2 md:grid-cols-2">
          {TEAM_CHANNELS.map(({ agent, platform, route, url }) => (
            <li key={agent} className="panel gap-2 p-4">
              <div className="flex flex-wrap items-center gap-2">
                <AgentBadge name={agent} />
                <span className="text-xs text-slate-400">{platform}</span>
              </div>
              <p className="text-sm text-slate-300">{route}</p>
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-sky-300">
                <a href={`#agent/${agent}/${["Cue", "Pickle", "Vooy"].includes(agent) ? "channels" : "rooms"}`}>{["Cue", "Pickle", "Vooy"].includes(agent) ? "실제 앱 대화" : "프로젝트 대화방"} →</a>
                <a href={teamMailUrl(agent)} target="_blank" rel="noreferrer">Gmail 작성 ↗</a>
                {url ? <a href={agent === "Dot" ? state?.dotChatUrl ?? url : url} target="_blank" rel="noreferrer">{platform === "앱" ? "공식 사이트" : platform} 열기 ↗</a> : null}
              </div>
              {agent === "Poke" ? <PokeConnection /> : null}
            </li>
          ))}
        </ul>
      </section> : null}
    </section>
  );
}

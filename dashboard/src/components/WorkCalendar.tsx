"use client";

import { useEffect, useMemo, useState } from "react";
import type { TeamTask } from "@/lib/types";
import { clockTime, eventDay, offsetDay, offsetMonth, seoulDay, type CalendarMonth, type PlannerEntry } from "@/lib/planner";
import { notionId } from "./HubDocument";

export function taskCalendar(tasks: TeamTask[]): PlannerEntry[] {
  return tasks.map(task => {
    const day = eventDay(task.deadline);
    return { id:task.url, source:"notion", title:task.title, day, lastDay:day, time:clockTime(task.deadline), detail:[task.state, task.role].filter(Boolean).join(" · "), url:"#doc/" + notionId(task.url) };
  });
}

export function WorkCalendar({ tasks }: { tasks: TeamTask[] }) {
  const today = seoulDay();
  const [month, setMonth] = useState(today.slice(0,7));
  const [focus, setFocus] = useState("");
  const [source, setSource] = useState("all");
  const [data, setData] = useState<CalendarMonth>();
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    const abort = new AbortController();
    setData(undefined);
    setError("");
    fetch("/api/planner?month=" + month, { signal:abort.signal, cache:"no-store" }).then(async r => {
      const result = await r.json();
      if (!r.ok) throw Error(result.error);
      if (!abort.signal.aborted) setData(result);
    }).catch(e => { if (!abort.signal.aborted) setError(e.message); });
    return () => abort.abort();
  }, [month, refresh]);
  const all = useMemo(() => [...taskCalendar(tasks), ...(data?.entries || [])].filter(e => source === "all" || e.source === source), [tasks, data, source]);
  const start = month + "-01";
  const end = offsetDay(offsetMonth(month,1) + "-01",-1);
  const padding = (new Date(start + "T12:00:00Z").getUTCDay() + 6) % 7;
  const inMonth = all.filter(e => e.day && e.day <= end && e.lastDay >= start).sort((a,b) => a.day.localeCompare(b.day) || (a.time || "").localeCompare(b.time || "") || a.title.localeCompare(b.title));
  const daily = (day:string) => inMonth.filter(e => e.day <= day && e.lastDay >= day);
  const list = focus === "undated" ? all.filter(e => !e.day) : focus ? daily(focus) : inMonth;
  const names = new Map([["notion","Notion 작업"], ...(data?.sources || []).map(s => [s.id,s.name] as [string,string])]);
  const move = (to:string) => {setMonth(to); setFocus("");};
  return <section className="planner">
    <div className="planner-tools"><div className="month-switch">
      <button aria-label="이전 달" onClick={() => move(offsetMonth(month,-1))}>‹</button>
      <h2>{Number(month.slice(0,4))}년 {Number(month.slice(5))}월</h2>
      <button aria-label="다음 달" onClick={() => move(offsetMonth(month,1))}>›</button>
      <button onClick={() => {move(today.slice(0,7));setFocus(today);}}>오늘</button>
    </div><label>캘린더 <select value={source} onChange={e=>setSource(e.target.value)}><option value="all">모든 캘린더</option>{Array.from(names, ([key,label])=><option key={key} value={key}>{label}</option>)}</select></label></div>
    {error || data?.issues.length ? <div className="hub-alert" role="status">{error || data?.issues.join(" ")} <button onClick={()=>setRefresh(v=>v+1)}>다시 조회</button></div> : !data && <p className="sync-note" role="status">Google 일정 조회 중…</p>}
    <div className="month-grid">{["월","화","수","목","금","토","일"].map(w=><span className="weekday" key={w}>{w}</span>)}
      {Array.from({length: Math.ceil((padding + Number(end.slice(-2))) / 7)*7},(_,i)=>{
        const day=offsetDay(start,i-padding);
        if (!day.startsWith(month)) return <span key={day} className="outside"/>;
        const entries=daily(day);
        return <button key={day} className={"month-cell"+(day===today?" today":"")} aria-pressed={focus===day} aria-label={day+" 일정 "+entries.length+"건"} onClick={()=>setFocus(focus===day?"":day)}>
          <span>{Number(day.slice(-2))}</span>{entries.slice(0,2).map(e=><small key={e.id} className={e.source==="notion"?"due":"event"}>{e.title}</small>)}{entries.length>2&&<em>+{entries.length-2}</em>}
        </button>;
      })}
    </div>
    <div className="section-title"><h2>{focus==="undated"?"날짜 미정":focus?focus+" 작업표":"이달의 작업표"} <small>{list.length}</small></h2><div className="planner-links">{focus&&<button onClick={()=>setFocus("")}>이달 전체</button>}<button onClick={()=>setFocus("undated")}>날짜 미정 보기</button></div></div>
    <div className="agenda-list">{list.map(entry=><a key={entry.id} href={entry.url} target={entry.url?.startsWith("https:")?"_blank":undefined} rel="noreferrer"><time>{entry.day.slice(5).replace("-","/") || "미정"}<small>{entry.time}</small></time><div><strong>{entry.title}</strong><small>{names.get(entry.source)}{entry.detail && " · "+entry.detail}{entry.lastDay>entry.day && " · "+entry.lastDay+"까지"}</small></div><span>↗</span></a>)}{!list.length&&<p className="hub-empty">이 범위에 표시할 일정이 없습니다.</p>}</div>
  </section>;
}

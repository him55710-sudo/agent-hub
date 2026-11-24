"use client";

import { participants, portrait, roleNames } from "@/lib/discussion";
import { clockTime, eventDay, seoulDay } from "@/lib/planner";
import type { TeamTask } from "@/lib/types";
import { notionId } from "./HubDocument";

export function StudioOverview({ tasks, photos, ready }: { tasks:TeamTask[]; photos:Record<string,string>; ready:boolean }) {
  const today=seoulDay();
  const now = new Date();
  const deadlineKey = (value:string) => eventDay(value) + "T" + (clockTime(value) || "23:59");
  const currentMinute = today + "T" + clockTime(now.toISOString());
  const upcoming=tasks.filter(t=>t.deadline && t.state!=="완료" && deadlineKey(t.deadline)>=currentMinute)
    .sort((a,b)=>deadlineKey(a.deadline).localeCompare(deadlineKey(b.deadline))).slice(0,4);
  const statuses=Array.from(new Set(["시작 전","진행 중","완료",...tasks.map(t=>t.state || "미지정")]));
  return <>
    <div className="studio-panels"><section className="studio-panel"><header><h2>다가오는 마감</h2><a href="#calendar">캘린더 열기 ↗</a></header>
      {upcoming.map(t=><a key={t.url} className="deadline-row" href={"#doc/"+notionId(t.url)}><time>{eventDay(t.deadline).slice(5).replace("-",".")}</time><span>{t.title}</span><small>{clockTime(t.deadline)||t.state}</small></a>)}
      {!upcoming.length&&<p className="hub-empty">{ready?"예정된 마감이 없습니다.":"작업을 불러오는 중…"}</p>}</section>
      <section className="studio-panel"><header><h2>작업 현황</h2><a href="#tasks">작업 보드 ↗</a></header><div className="status-total"><b>{ready?tasks.length:"—"}</b><span>Notion 작업</span></div><div className="progress-track" aria-hidden="true">{statuses.map((status,i)=><i key={status} style={{flexGrow:tasks.filter(t=>(t.state||"미지정")===status).length,background:["#c4c6c9","#f16a4e","#272727","#999"][Math.min(i,3)]}}/>)}</div>
      <div className="status-breakdown">{statuses.map((status,i)=><a key={status} href={"#tasks/"+encodeURIComponent(status)}><i style={{background:["#c4c6c9","#f16a4e","#272727","#999"][Math.min(i,3)]}}/>{status}<b>{ready?tasks.filter(t=>(t.state||"미지정")===status).length:"—"}</b></a>)}</div></section></div>
    <div className="section-title"><h2>에이전트 팀</h2><a href="#map">팀 연결도 ↗</a></div>
    <div className="cast-grid">{participants.map(role=><a key={role} href={"#agent/"+role}><img alt="" src={photos[role] || portrait(role)}/><div><strong>{role}</strong><small>{roleNames[role]}</small></div></a>)}</div>
  </>;
}

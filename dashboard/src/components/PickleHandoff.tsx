"use client";
import { useState } from "react";
import { TEAM_GMAIL } from "@/lib/team-channels";
import type { TeamTask } from "@/lib/types";

export default function PickleHandoff({ tasks, onDraft }: { tasks: TeamTask[]; onDraft: (body:string)=>void }) {
  const [url,setUrl]=useState("");
  const [notice,setNotice]=useState("");
  const task=tasks.find(t=>t.url===url);
  const query='from:me to:me subject:"[에이전트-허브][TO:Pickle]"';
  const instructions="매일 오전 9시(한국 시간)에 내 Gmail에서 "+query+"에 해당하는 내 요청만 확인해 줘. 원래 스레드에 [FROM:Pickle]로 회신한 요청은 건너뛰어. 새 요청마다 연결된 Notion 작업을 열고 검수 결과, 근거, 다음 행동을 같은 Gmail 스레드에 한 번만 [FROM:Pickle]로 회신해 줘. 프로젝트 요청에 AH-DONE 형식이 있으면 그대로 지켜 줘. 외부 발송이나 제출이 필요하면 내 확인을 기다려 줘.";
  return <section className="ops-card handoff"><h2>Pickle 검수 요청</h2><p>작업 원본과 다음 인계 내용을 팀 Gmail의 [TO:Pickle] 요청으로 준비합니다.</p>
    <div className="handoff-select"><select aria-label="검수할 Notion 작업" value={url} onChange={e=>setUrl(e.target.value)}><option value="">Notion 작업 선택</option>{tasks.map(t=><option key={t.url} value={t.url}>{t.title}</option>)}</select>
    <button disabled={!task} onClick={()=>{if(task) onDraft([task.title+" 검수 요청",task.url,task.next && "현재 인계 사항\n"+task.next,"검수 결과와 근거를 같은 스레드에 [FROM:Pickle]로 회신해 주세요."].filter(Boolean).join("\n\n"));}}>검수 초안 준비</button></div>
    <details><summary>Pickle 앱에서 받은편지함 점검 예약하기</summary><p>Pickle 앱의 Connections에서 Gmail과 Notion을 연결한 뒤 아래 문장을 기존 Pickle 대화에 입력하면 됩니다. 제안 시각은 매일 오전 9시입니다.</p><pre>{instructions}</pre><button onClick={async()=>{try{await navigator.clipboard.writeText(instructions);setNotice("예약 문구를 복사했습니다.");}catch{setNotice("위 예약 문구를 선택해 복사해 주세요.");}}}>예약 문구 복사</button><small role="status">{notice}</small></details>
    <div className="ops-links"><a href={"https://mail.google.com/mail/u/?authuser="+encodeURIComponent(TEAM_GMAIL)+"#search/"+encodeURIComponent(query)} target="_blank" rel="noreferrer">Pickle 요청함 ↗</a><a href="https://www.pickle.com/help/tasks/scheduled" target="_blank" rel="noreferrer">예약 작업 안내 ↗</a></div>
  </section>;
}

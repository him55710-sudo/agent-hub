"use client";

import {useEffect, useRef, useState, type FormEvent} from "react";
import {agendaNames, councilResult, members} from "@/lib/kirio";
import {activeSteps, stageState, type ProjectRun} from "@/lib/project-plan";
import {portrait,roleNames} from "@/lib/discussion";
import {submissionReceipt} from "@/lib/contest-status";
import type {ContestState} from "@/lib/contest-desk";
import "./company-desk.css";

const stamp=(iso:string)=>new Intl.DateTimeFormat("ko-KR",{timeZone:"Asia/Seoul",month:"long",day:"numeric",hour:"2-digit",minute:"2-digit"}).format(new Date(iso));
const prompts=[
  ["✧","아이디어 기획","심사 기준에 맞는 아이디어 세 가지를 비교하고, 가장 설득력 있는 기획안을 작성해 줘."],
  ["⌘","개발 실행","제출 가능한 데모의 기능 범위와 작업 순서를 정하고 구현해 줘."],
  ["⌕","자료 조사","공식 출처를 조사하고 기획에 인용할 근거를 정리해 줘."],
  ["◎","검증·비판","심사위원의 관점에서 기획의 약점과 보완안을 검토해 줘."],
  ["▤","발표 자료","핵심 아이디어와 검증 결과를 발표 자료로 구성해 줘."]
];
async function request(path:string, body?:object){
  const response=await fetch(path,body?{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)}:{cache:"no-store"});
  const data=await response.json();
  if(!response.ok)throw Error(data.error || "요청을 처리하지 못했습니다.");
  return data;
}
const openRun=(run:ProjectRun)=>"#"+(run.council?"kirio/":"room/")+run.id;
function phase(run:ProjectRun){
  const round=run.council?.rounds.at(-1);
  if(run.paused || run.suspension)return "일시정지";
  if(run.council?.state==="complete")return "최종 검증 완료";
  if(run.council?.state==="hold")return "결정 보류";
  return round?agendaNames[round.agenda]:stageState(activeSteps(run)[0] || run.stages[0]);
}
export default function CompanyDesk({runs,photos,pokeConfigured,onRefresh}:{
  runs:ProjectRun[];photos:Record<string,string>;pokeConfigured:boolean;onRefresh:()=>Promise<void>
}){
  const [desk,setDesk]=useState<ContestState>();
  const [brief,setBrief]=useState(""),[target,setTarget]=useState("contest");
  const [pending,setPending]=useState(false),[notice,setNotice]=useState(""),[issue,setIssue]=useState("");
  const input=useRef<HTMLTextAreaElement>(null), attempt=useRef({signature:"",id:""});
  const locked=useRef(false);
  const isPoke=target==="poke"||target==="poke-json";
  useEffect(()=>{
    let active=true;
    async function load(){try{const current=await request("/api/contest-desk");if(active&&!locked.current){setDesk(current);setIssue("");}}
      catch(e){if(active)setIssue((e as Error).message);}}
    void load();const timer=setInterval(load,15000);
    return ()=>{active=false;clearInterval(timer);};
  },[]);
  async function action(work:()=>Promise<void>){
    if(locked.current)return;
    locked.current=true;setPending(true);setNotice("");
    try{await work();}catch(e){setNotice((e as Error).message);}
    finally{locked.current=false;setPending(false);}
  }
  function send(e:FormEvent){
    e.preventDefault();if(!brief.trim())return;
    void action(async()=>{
      if(isPoke){
        let payload;
        if(target==="poke-json"){try {payload=JSON.parse(brief);}catch{throw Error("올바른 JSON 객체를 입력하세요.");}}
        const result=await request("/api/team-feed/poke",target==="poke-json"?{action:"json",payload}:{action:"message",message:brief.trim()});
        setBrief("");setNotice(result.message);return;
      }
      const signature=JSON.stringify([target,brief]);
      if(attempt.current.signature!==signature)attempt.current={signature,id:crypto.randomUUID()};
      const {run}=await request("/api/projects",{action:"council",id:attempt.current.id,project:target==="contest"?"kirio-contest":"hub",track:target,brief:brief.trim(),allowCode:true,continuous:false});
      await onRefresh();window.location.hash=openRun(run);
    });
  }
  const current=runs.filter(r=>!r.paused&&!r.suspension&&r.stages.length&&
    (!r.contest?.deadline || Date.parse(r.contest.deadline)>Date.now())&&
    (r.council?["active","hold"].includes(r.council.state):r.stages.some(s=>s.status!=="done")));
  const entries=[...(desk?.opportunities || [])].sort((a,b)=>(Date.parse(a.deadline)-a.hours*3600000)-(Date.parse(b.deadline)-b.hours*3600000)||b.merit-a.merit);
  const choices=entries.filter(x=>!x.approved&&Date.parse(x.deadline)>Date.now()&&runs.some(r=>
    r.id===x.councilId&&!r.council?.internalDraft&&councilResult(r)));
  const scan=desk?.scans.at(-1);
  return <div className="company-desk">
    <div className="company-top"><span>Kirio <i>/</i> 팀 작업실</span><a href="#archive/records">활동 기록 ↗</a></div>
    <section className="company-hero">
      <div className="company-mark" aria-hidden="true"><img src="/brand/autoss.webp" alt=""/></div>
      <h1>현수님, 오늘 AI 팀에게<br className="company-break"/> 무엇을 맡길까요?</h1>
      <form onSubmit={send} className="company-composer">
        <textarea aria-label="팀에 맡길 일" ref={input} maxLength={target==="poke-json"?32000:2000} value={brief} onChange={e=>setBrief(e.target.value)} placeholder={target==="poke-json"?'{"message":"요청 내용","context":{}}':"예) 해커톤 아이디어를 기획하고 3일 안에 데모를 만들어 줘"}/>
        <div><label><span aria-hidden="true">◇</span><select aria-label="요청 대상" value={target} onChange={e=>setTarget(e.target.value)}>
          <option value="contest">공모전 프로젝트</option><option value="operations">팀 운영 프로젝트</option><option value="poke">Poke API · 메시지</option><option value="poke-json">Poke API · JSON</option></select></label>
          <button className="company-send" disabled={pending||!brief.trim()||(isPoke&&!pokeConfigured)} aria-label={isPoke?"Poke에 보내기":"팀 회의 시작"}>→</button></div>
      </form>
      {isPoke&&<a className="company-config-link" href="#agent/Poke/channels">{pokeConfigured?"Poke V2 API 설정":"Poke V2 키 연결"} ↗</a>}
      <div className="company-shortcuts">{prompts.map(([icon,label,text])=><button key={label} onClick={()=>{setBrief(text);input.current?.focus();}}><span aria-hidden="true">{icon}</span>{label}</button>)}</div>
    </section>
    {notice&&<p role="status" className="company-notice">{notice}</p>}
    {issue&&<p role="alert" className="company-notice">{issue}</p>}
    <section className="company-team"><header><h2>AI 팀 상태</h2><span>담당 에이전트 {members.length}명</span><a className="company-screens-link" href="#screens">실제 화면 ↗</a></header>
      <div className="company-roster">{members.map(role=>{
        const reply=runs.filter(r=>r.mode==="connected").flatMap(r=>r.stages).filter(s=>s.role===role&&s.status==="done"&&s.finished&&(s.browserReply||s.notionReply||s.androidJobId||s.cueWebhookReply||s.messengerReply)).map(s=>s.finished!).sort().at(-1);
        const step=current.flatMap(activeSteps).find(s=>s.role===role);
        return <a href={"#agent/"+role} key={role} title={reply?"최근 실제 회신 "+stamp(reply):"실제 서비스 화면 열기"}><img alt="" src={portrait(role)}/><div><strong>{role}</strong><small>{roleNames[role]} · {step?stageState(step):"대기"}</small></div><i className={step?"assigned":""}/></a>;
      })}</div>
    </section>
    <div className="company-panels">
      <section><header><h2>진행 중인 작업</h2><a href="#kirio">회의실 ↗</a></header>
        {current.length?current.slice(0,4).map(r=>{
          const round=r.council?.rounds.at(-1),steps=round?r.stages.filter(s=>s.roundId===round.id):r.stages;
          const done=steps.filter(s=>s.status==="done").length;
          return <a className="company-run" key={r.id} href={openRun(r)}><strong>{r.title}</strong><small>{phase(r)} · {done}/{steps.length} 완료</small><progress max={steps.length||1} value={done}/></a>;
        }):<p className="company-empty">진행 중인 프로젝트가 없습니다.</p>}
      </section>
      <section id="company-decisions"><header><h2>결정 대기 <b>{choices.length}</b></h2><a href="#questions">확인 요청 ↗</a></header>
        {choices.length?choices.map(x=><div className="company-decision" key={x.id}><a href={"#kirio/"+x.councilId}>{x.title} ↗</a><small>최종 투표 완료 · {stamp(x.deadline)} 마감</small><button disabled={pending} onClick={()=>void action(async()=>{setDesk(await request("/api/contest-desk",{action:"approve",id:x.id}));setNotice("Pickle 제출을 승인했습니다.");})}>Pickle 제출 승인</button></div>):
        <p className="company-empty">제출 승인을 기다리는 공모전이 없습니다.</p>}
      </section>
    </div>
    <section className="company-board"><header><div><span className="company-eyebrow">CONTEST DESK</span><h2>공모전 운영 보드</h2></div>
      {desk&&<button disabled={pending} onClick={()=>void action(async()=>{setDesk(await request("/api/contest-desk",{action:"schedule",enabled:!desk.enabled}));})}>{desk.enabled?"정오 탐색 중지":"정오 탐색 켜기"}</button>}</header>
      <div className="company-schedule"><div><i/><strong>매일 12:00</strong> 한국시간 · Instinct 선별</div><span>{!desk?"일정 확인 중":desk.enabled?"다음 탐색 "+stamp(desk.next):"탐색 중지됨"}</span></div>
      {scan&&<p>최근 탐색 <a href={"#room/"+scan.id}>{scan.day} ↗</a> · {scan.sources.join(" / ")} · {scan.imported?"선별 완료":"선별 결과 대기"} {scan.issue}</p>}
      {desk?.issue&&<p role="status">{desk.issue}</p>}
      {entries.length?<div className="company-entries">{entries.map(x=>{
        const r=runs.find(r=>r.id===x.councilId),submission=runs.find(r=>r.id===x.submissionId),receipt=submissionReceipt(submission);
        const expired=Date.parse(x.deadline)<=Date.now();
        const state=receipt?"접수 확인":submission?.stages[0]?.status==="done"?"접수증 확인 필요":expired?"마감":x.approved?"제출 진행":r?phase(r):Date.parse(x.deadline)-Date.now()<x.hours*3600000?"작업 시간 부족":"배정 대기";
        return <article key={x.id}><div><small>{state} · 적합도 {x.merit}/5</small><h3><a href={x.url} target="_blank" rel="noreferrer">{x.title} ↗</a></h3><p>{x.reason}</p></div><div><time>{stamp(x.deadline)} 마감</time><small>예상 {x.hours}시간</small>{r&&<a href={openRun(r)}>팀 회의 ↗</a>}{submission&&<a href={openRun(submission)}>Pickle 제출 기록 ↗</a>}{receipt&&<span>접수증 {receipt}</span>}</div></article>;
      })}</div>:<p className="company-empty">선정된 공고가 들어오면 마감, 예상 작업 시간, 선정 근거를 여기에 표시합니다.</p>}
    </section>
  </div>;
}

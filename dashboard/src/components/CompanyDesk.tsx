"use client";

import {useEffect, useRef, useState, type FormEvent} from "react";
import {agendaNames, members} from "@/lib/kirio";
import {stageState, type ProjectRun} from "@/lib/project-plan";
import type {WorkspaceOverview} from "@/lib/project-checklist";
import {portrait,roleNames} from "@/lib/discussion";
import {submissionReceipt} from "@/lib/contest-status";
import type {ContestState} from "@/lib/contest-desk";
import type {ActiveRole} from "@/lib/operating-guide";
import type {ServiceSetup} from "@/lib/service-setup";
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
  const options=body?{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)}:{cache:"no-store" as const};
  const response=await fetch(path,{...options,signal:AbortSignal.timeout(body?45000:20000)}).catch(()=>{
    throw Error(body?"서버의 접수 응답을 확인하지 못했습니다. 요청을 그대로 두고 다시 시도하세요.":"실행 서버에 연결하지 못했습니다.");
  });
  const data=await response.json().catch(()=>null);
  if(response.status===401||response.status===403)throw Error(data?.error || "연결된 Google 계정으로 다시 로그인해 주세요.");
  if(!response.ok||!data)throw Error(data?.error || (response.status>=500?"실행 서버의 응답을 확인하지 못했습니다. 잠시 후 다시 시도하세요.":"요청을 처리하지 못했습니다."));
  return data;
}
const openRun=(run:ProjectRun)=>"#"+(run.council?"kirio/":"room/")+run.id;
function phase(run:ProjectRun, activeIds:Set<string>){
  const round=run.council?.rounds.at(-1);
  if(run.paused || run.suspension)return "일시정지";
  if(run.council?.state==="complete")return "최종 검증 완료";
  if(run.council?.state==="hold")return "결정 보류";
  const step=run.stages.find(item=>activeIds.has(item.id)) || run.stages[0];
  return round?agendaNames[round.agenda]:step?stageState(step):"배정 대기";
}
export default function CompanyDesk({overview,photos,remoteAccount,onAccepted}:{
  overview?:WorkspaceOverview;photos:Record<string,string>;remoteAccount?:string;onAccepted:(run:ProjectRun)=>void
}){
  const [desk,setDesk]=useState<ContestState>();
  const [brief,setBrief]=useState(""),[target,setTarget]=useState("contest");
  const [pending,setPending]=useState(false),[notice,setNotice]=useState(""),[issue,setIssue]=useState("");
  const [pokeConfigured,setPokeConfigured]=useState<boolean>();
  const [team,setTeam]=useState<{roles:ActiveRole[];agents:ServiceSetup[]}>();
  const [teamIssue,setTeamIssue]=useState("");
  const input=useRef<HTMLTextAreaElement>(null), attempt=useRef({signature:"",id:""});
  const locked=useRef(false);
  const teamVersion=useRef(0);
  const isPoke=target==="poke"||target==="poke-json";
  const draftKey="autoss:team-command:"+ (remoteAccount || "pc");
  const runs=overview?.runs||[];
  const activeIds=new Set(overview?.activeIds);
  const verifiedIds=new Set(overview?.verifiedIds);
  useEffect(()=>{
    const controller=new AbortController();let loading=false;
    async function load(){
      if(loading||document.hidden||locked.current)return;
      loading=true;const version=teamVersion.current;
      try {
        const response=await fetch("/api/team-setup",{cache:"no-store",signal:controller.signal});
        if(!response.ok)throw Error("팀 연결 상태를 읽지 못했습니다.");
        const value=await response.json();
        if(!controller.signal.aborted&&!locked.current&&version===teamVersion.current){setTeam(value);setTeamIssue("");}
      }catch{if(!controller.signal.aborted&&version===teamVersion.current)setTeamIssue("팀 연결 상태를 읽지 못했습니다. 서비스 설정에서 연결을 확인해 주세요.");}
      finally{loading=false;}
    }
    void load();const timer=setInterval(()=>void load(),10000);
    document.addEventListener('visibilitychange',load);
    return ()=>{controller.abort();clearInterval(timer);document.removeEventListener('visibilitychange',load);};
  },[remoteAccount]);
  useEffect(()=>{
    try{
      const saved=JSON.parse(sessionStorage.getItem(draftKey)||"null");
      if(typeof saved?.brief==="string"&&["contest","operations","poke","poke-json"].includes(saved.target)){
        setBrief(saved.brief);setTarget(saved.target);
        if(typeof saved.attempt?.id==="string"&&typeof saved.attempt.signature==="string")attempt.current=saved.attempt;
      }
    }catch{}
  },[draftKey]);
  function saveDraft(nextBrief:string,nextTarget:string){
    try{
      if(nextBrief)sessionStorage.setItem(draftKey,JSON.stringify({brief:nextBrief,target:nextTarget,attempt:attempt.current}));
      else sessionStorage.removeItem(draftKey);
    }catch{}
  }
  useEffect(()=>{
    if(!isPoke)return;
    let active=true;
    async function check(){
      try{const result=await request("/api/team-feed/poke");if(active)setPokeConfigured(result.configured===true);}
      catch{if(active)setPokeConfigured(undefined);}
    }
    void check();return()=>{active=false;};
  },[isPoke]);
  useEffect(()=>{
    let active=true,busy=false;
    async function load(){
      if(busy||document.hidden)return;
      busy=true;
      try{const current=await request("/api/contest-desk");if(active&&!locked.current){setDesk(current);setIssue("");}}
      catch(e){if(active)setIssue((e as Error).message);}
      finally{busy=false;}
    }
    void load();const timer=setInterval(load,15000);
    document.addEventListener("visibilitychange",load);
    return ()=>{active=false;clearInterval(timer);document.removeEventListener("visibilitychange",load);};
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
        setBrief("");saveDraft("",target);setNotice(result.message);return;
      }
      if(!team?.roles.length)throw Error("함께 작업할 에이전트를 선택해 주세요.");
      const signature=JSON.stringify([target,brief,team.roles]);
      if(attempt.current.signature!==signature)attempt.current={signature,id:crypto.randomUUID()};
      saveDraft(brief,target);
      const {run}=await request("/api/projects",{action:"collaborate",id:attempt.current.id,project:target==="contest"?"kirio-contest":"hub",roles:team.roles,brief:brief.trim()});
      if(!run || run.id!==attempt.current.id)throw Error("서버의 접수 응답을 확인하지 못했습니다. 요청을 그대로 두고 다시 시도하세요.");
      setBrief("");saveDraft("",target);attempt.current={signature:"",id:""};onAccepted(run);
    });
  }
  const current=runs.filter(r=>!r.paused&&!r.suspension&&r.stages.length&&
    (!r.contest?.deadline || Date.parse(r.contest.deadline)>Date.now())&&
    (r.council?["active","hold"].includes(r.council.state):r.stages.some(s=>s.status!=="done")));
  const entries=[...(desk?.opportunities || [])].sort((a,b)=>(Date.parse(a.deadline)-a.hours*3600000)-(Date.parse(b.deadline)-b.hours*3600000)||b.merit-a.merit);
  const choices=entries.filter(x=>!x.approved&&Date.parse(x.deadline)>Date.now()&&x.councilId&&verifiedIds.has(x.councilId));
  const scan=desk?.scans.at(-1);
  return <div className="company-desk">
    <div className="company-top"><span>Kirio <i>/</i> 팀 작업실</span><a href="#checklist">프로젝트 체크리스트 ↗</a></div>
    <section className="company-hero">
      <div className="company-mark" aria-hidden="true"><img src="/brand/autoss.webp" alt=""/></div>
      <h1>오늘 AI 팀에게<br className="company-break"/> 무엇을 맡길까요?</h1>
      <form onSubmit={send} className="company-composer">
        <textarea aria-label="팀에 맡길 일" ref={input} disabled={pending} maxLength={target==="poke-json"?32000:2000} value={brief} onChange={e=>{setBrief(e.target.value);saveDraft(e.target.value,target);}} placeholder={target==="poke-json"?'{"message":"요청 내용","context":{}}':"예) 해커톤 아이디어를 기획하고 3일 안에 데모를 만들어 줘"}/>
        <div><label><span aria-hidden="true">◇</span><select aria-label="요청 대상" disabled={pending} value={target} onChange={e=>{setTarget(e.target.value);saveDraft(brief,e.target.value);}}>
          <option value="contest">공모전·해커톤</option><option value="operations">서비스 기획·제작</option><option value="poke">Poke API · 메시지</option><option value="poke-json">Poke API · JSON</option></select></label>
          <button className="company-send" disabled={pending||!brief.trim()||(isPoke?!pokeConfigured:!team?.roles.length)}>{pending?"접수 중…":isPoke?"보내기":"함께 작업 시작"}</button></div>
      </form>
      {!isPoke&&<fieldset className="company-team-picker" disabled={pending||!team}>
        <legend>함께 일할 에이전트</legend>
        <div>{members.map(role=>{
          const agent=team?.agents.find(row=>row.role===role);
          const selected=team?.roles.includes(role)===true;
          const state=agent?.state;
          const label=!agent?"확인 중":state==="unconfigured"?"로그인 연결 필요":state==="attention"?"연결 확인 필요":state==="paused"?"일시정지":state==="limited"?"사용량 제한":state==="ready"?"연결됨":"연결 저장됨";
          return <label key={role} data-selected={selected}>
            <input type="checkbox" checked={selected} onChange={()=>void action(async()=>{
              teamVersion.current++;
              const roles=selected?team!.roles.filter(member=>member!==role):[...team!.roles,role];
              if(!roles.length)throw Error("에이전트를 한 명 이상 선택해 주세요.");
              const saved=await request("/api/team-setup",{roles});
              setTeam(current=>current?{...current,roles:saved.roles}:current);
            })}/>
            <img src={photos[role]||portrait(role)} alt=""/><span><b>{role}</b><small>{label}</small></span>
          </label>;
        })}</div>
        <a href="#services">서비스 로그인·연결 설정 ↗</a>
      </fieldset>}
      {teamIssue&&<p role="status" className="company-notice">{teamIssue}</p>}
      {isPoke&&<a className="company-config-link" href="#agent/Poke/channels">{pokeConfigured?"Poke V2 API 설정":"Poke V2 키 연결"} ↗</a>}
      {notice&&<p role="status" className="company-notice">{notice}</p>}
      <div className="company-shortcuts">{prompts.map(([icon,label,text])=><button key={label} disabled={pending} onClick={()=>{setBrief(text);saveDraft(text,target);input.current?.focus();}}><span aria-hidden="true">{icon}</span>{label}</button>)}</div>
    </section>
    {issue&&<p role="alert" className="company-notice">{issue}</p>}
    <section className="company-team"><header><h2>AI 팀 상태</h2><span>담당 에이전트 {members.length}명</span><a className="company-screens-link" href="#screens">실제 화면 ↗</a></header>
      <div className="company-roster">{members.map(role=>{
        const reply=overview?.actualReplies[role];
        const step=current.flatMap(run=>run.stages).find(s=>s.role===role&&activeIds.has(s.id));
        return <a href={"#agent/"+role} key={role} title={reply?"최근 실제 회신 "+stamp(reply):"실제 서비스 화면 열기"}><img alt="" src={photos[role]||portrait(role)}/><div><strong>{role}</strong><small>{roleNames[role]} · {step?stageState(step):overview?"배정 없음":"확인 중"}</small></div><i className={step?"assigned":""}/></a>;
      })}</div>
    </section>
    <div className="company-panels">
      <section><header><h2>진행 중인 작업</h2><a href="#kirio">회의실 ↗</a></header>
        {current.length?current.slice(0,4).map(r=>{
          const round=r.council?.rounds.at(-1),steps=round?r.stages.filter(s=>s.roundId===round.id):r.stages;
          const done=steps.filter(s=>s.status==="done").length;
          return <a className="company-run" key={r.id} href={openRun(r)}><strong>{r.title}</strong><small>{phase(r,activeIds)} · {done}/{steps.length} 완료</small><progress max={steps.length||1} value={done}/></a>;
        }):<p className="company-empty">{overview?"진행 중인 프로젝트가 없습니다.":"프로젝트 기록 확인 중…"}</p>}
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
        const state=receipt?"접수 확인":submission?.stages[0]?.status==="done"?"접수증 확인 필요":expired?"마감":x.approved?"제출 진행":r?phase(r,activeIds):Date.parse(x.deadline)-Date.now()<x.hours*3600000?"작업 시간 부족":"배정 대기";
        return <article key={x.id}><div><small>{state} · 적합도 {x.merit}/5</small><h3><a href={x.url} target="_blank" rel="noreferrer">{x.title} ↗</a></h3><p>{x.reason}</p></div><div><time>{stamp(x.deadline)} 마감</time><small>예상 {x.hours}시간</small>{r&&<a href={openRun(r)}>팀 회의 ↗</a>}{submission&&<a href={openRun(submission)}>Pickle 제출 기록 ↗</a>}{receipt&&<span>접수증 {receipt}</span>}</div></article>;
      })}</div>:<p className="company-empty">선정된 공고가 들어오면 마감, 예상 작업 시간, 선정 근거를 여기에 표시합니다.</p>}
    </section>
  </div>;
}

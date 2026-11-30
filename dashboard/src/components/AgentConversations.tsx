"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import type { BusMessage, BusSession } from "@/lib/agent-message-bus";
import type { AgentHealth } from "@/lib/agent-registry";
import type {SavedBrowserDraft} from "@/lib/browser-draft-recovery";
import { portrait } from "@/lib/discussion";
import CollaborationBoard from './CollaborationBoard';
import "./agent-conversations.css";

type Agent = {id:string;transport:string;health:AgentHealth};
type Data = {sessions:BusSession[];messages?:BusMessage[];drafts?:SavedBrowserDraft[];agents:Agent[];
  metrics:{from:string;to:string;attempts:number;received:number;averageReplyMs:number|null;verification:string}[]};
const deliveryNames:Record<BusMessage["delivery"],string>={queued:"전송 대기",dispatching:"전달 중",accepted:"연결에서 접수",
  delivered:"실제 대화에 전달",received:"실제 답변 수신",uncertain:"전송 여부 확인 중",attention:"확인 필요"};
const healthNames:Record<AgentHealth["state"],string>={ready:"연결 확인",unconfigured:"연결 필요",paused:"일시정지",
  unavailable:"연결 확인 필요",limited:"사용량 제한",unobserved:"대화 확인 대기"};
function requestIssue(error:unknown,fallback:string){
  if(error instanceof Error){
    if(["TimeoutError","AbortError"].includes(error.name))return "실행기 응답이 늦어지고 있습니다. 기존 기록을 유지하며 다시 확인합니다.";
    if(error.name==="TypeError"&&/fetch|network/i.test(error.message))return "실행기에 연결하지 못했습니다. 연결 상태를 확인하세요.";
    return error.message;
  }
  return fallback;
}
async function post(body:unknown) {
  const response=await fetch("/api/agent-messages",{method:"POST",headers:{"Content-Type":"application/json"},
    body:JSON.stringify(body),signal:AbortSignal.timeout(45000)});
  const data=await response.json(); if (!response.ok) throw Error(data.error||"요청 상태를 확인하지 못했습니다."); return data;
}
export default function AgentConversations({folders,selectedSession}:{folders:{id:string;title:string}[];selectedSession?:string}) {
  const [data,setData]=useState<Data>(), [issue,setIssue]=useState(""), [reload,setReload]=useState(0);
  const [project,setProject]=useState("hub"), [to,setTo]=useState("Cue"), [body,setBody]=useState(""), [busy,setBusy]=useState(false);
  const [participants,setParticipants]=useState(["Cue","Instinct","Poke","Dot","Pickle","Vooy"]);
  const [mode,setMode]=useState<'team'|'discussion'|'direct'>('team');
  const [projectFilter,setProjectFilter]=useState('all');
  const [answers,setAnswers]=useState<Record<string,string>>({});
  const answerIds=useRef<Record<string,{body:string;id:string}>>({});
  const draftIds=useRef<Record<string,string>>({});
  const pending=useRef<{signature:string;sessionId:string;messageId:string}|undefined>(undefined);
  const selected=data?.sessions.find(s=>s.id===selectedSession);
  const loadedDefaults=useRef(false);
  useEffect(()=>{
    if(loadedDefaults.current||!data?.agents.length)return;
    loadedDefaults.current=true;
    const connected=data.agents.filter(a=>['ready','unobserved'].includes(a.health.state)).map(a=>a.id);
    setParticipants([...new Set(['Cue',...connected])]);
  },[data?.agents]);
  useEffect(()=>{if(!folders.some(f=>f.id===project)&&folders[0])setProject(folders[0].id);},[folders,project]);
  useEffect(()=>{
    const controller=new AbortController(); let running=false;
    const refresh=async()=>{
      if (running || document.hidden) return; running=true;
      try {
        const response=await fetch("/api/agent-messages"+(selectedSession?"?session="+encodeURIComponent(selectedSession):""),
          {cache:"no-store",signal:AbortSignal.any([controller.signal,AbortSignal.timeout(20000)])});
        const value=await response.json(); if (!response.ok) throw Error(value.error||"대화를 불러오지 못했습니다.");
        if (!controller.signal.aborted){setData(value);setIssue("");}
      } catch(error) {if(!controller.signal.aborted)setIssue(requestIssue(error,"실행기 연결을 확인하세요."));}
      finally {running=false;}
    };
    void refresh(); const timer=setInterval(()=>void refresh(),2000);
    const visible=()=>{if(!document.hidden)void refresh();}; document.addEventListener("visibilitychange",visible);
    return ()=>{controller.abort();clearInterval(timer);document.removeEventListener("visibilitychange",visible);};
  },[selectedSession,reload]);
  useEffect(()=>{
    const available=selected?.participants||participants;
    if (!available.includes(to)) setTo(available[0]||"");
  },[selected,participants,to]);
  async function submit(event:FormEvent) {
    event.preventDefault(); if (busy || !body.trim()) return;
    setBusy(true);setIssue("");
    const target=!selectedSession&&mode!=='direct'?'Cue':to;
    const payload={sessionId:selectedSession,project,to:target,body,participants,mode};
    const signature=JSON.stringify(payload);
    try {
      if (!pending.current) {try {pending.current=JSON.parse(sessionStorage.getItem("autoss-direct-pending")||"null")||undefined;}catch{}}
      if (pending.current?.signature!==signature) pending.current={signature,sessionId:selectedSession||crypto.randomUUID(),messageId:crypto.randomUUID()};
      const ids=pending.current!; sessionStorage.setItem("autoss-direct-pending",JSON.stringify(ids));
      if(!selectedSession&&mode!=='direct')await post({action:'collaborate',id:ids.sessionId,messageId:ids.messageId,
        projectId:project,title:body.trim().split('\n')[0].slice(0,80),participants,body,mode});
      else{
        if (!selectedSession) await post({action:"create",id:ids.sessionId,projectId:project,title:body.trim().split("\n")[0].slice(0,80),participants});
        await post({action:"message",sessionId:ids.sessionId,to:target,body,id:ids.messageId});
      }
      setBody("");pending.current=undefined;sessionStorage.removeItem("autoss-direct-pending");
      window.location.hash="direct/"+ids.sessionId;setReload(n=>n+1);
    } catch(error) {setIssue(requestIssue(error,"요청 결과를 확인하지 못했습니다.")+" 같은 내용으로 다시 누르면 기존 요청 번호로 확인합니다.");}
    finally {setBusy(false);}
  }
  async function toggleActive() {
    if (!selected || busy) return;setBusy(true);
    try {await post({action:"active",sessionId:selected.id,active:!selected.active});setReload(n=>n+1);}
    catch(error){setIssue(requestIssue(error,"상태를 바꾸지 못했습니다."));}
    finally{setBusy(false);}
  }
  async function answerQuestion(message:BusMessage,event:FormEvent) {
    event.preventDefault(); const value=answers[message.id]; if(!value?.trim()||busy)return;
    setBusy(true);setIssue("");
    try {
      const prior=answerIds.current[message.id];
      const request=prior?.body===value?prior:{body:value,id:crypto.randomUUID()};answerIds.current[message.id]=request;
      await post({action:"answer",sourceId:message.id,...request});setReload(n=>n+1);
    }catch(error){setIssue(requestIssue(error,"답변 전달 상태를 확인하세요."));}
    finally{setBusy(false);}
  }
  async function recoverDraft(message:BusMessage,action:"draft-review"|"draft-park"|"draft-restore",saved?:SavedBrowserDraft){
    if(busy)return;setBusy(true);setIssue("");
    try{
      const id=saved?.id||(draftIds.current[message.id]??=crypto.randomUUID());
      await post({action,id,messageId:message.id});setReload(n=>n+1);
    }catch(error){setIssue(requestIssue(error,"초안 보관 상태를 확인하세요."));}
    finally{setBusy(false);}
  }
  const choices=selected?.participants||participants;
  const messages=data?.messages||[];
  const urgent=(m:BusMessage)=>m.ownerQuestion?.status==='open'||!!m.issue&&m.work!=='done';
  const messageCard=(m:BusMessage)=><article id={'collab-message-'+m.id} className={"direct-message"+(m.from==="owner"?" direct-owner":"")} key={m.id}>
        <header><strong>{m.control?.kind==='team-results'?'autoss · 결과 취합':m.control?"autoss · 전달 알림":m.from==="owner"?"나":m.from} → {m.to}</strong><span>{deliveryNames[m.delivery]}</span></header>
        <p>{m.body}</p>
        <footer><time dateTime={m.at}>{new Date(m.at).toLocaleString("ko-KR",{timeZone:"Asia/Seoul",month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit",second:"2-digit"})}</time>
          <span>{m.work==="waiting"?"동료 답변을 기다리는 중":m.work==="done"?"작업 완료":m.work==="blocked"?"작업 보류":""}</span></footer>
        {m.issue&&<p className="direct-error" role="status">{m.issue}</p>}
        {m.to==="Instinct"&&m.issue?.includes("기존 초안")&&!data?.drafts?.some(d=>d.messageId===m.id)&&
          <button disabled={busy} onClick={()=>void recoverDraft(m,"draft-review")}>기존 초안 확인·보관</button>}
        {data?.drafts?.filter(d=>d.messageId===m.id).map(d=><div className="direct-result" key={d.id}>
          <strong>기존 초안 · {d.sourceTitle||"Instinct 대화"}</strong>
          {d.sourceProjectId&&<p><a href={"#folder/"+d.sourceProjectId}>원래 프로젝트 보기</a></p>}
          <p>{d.body.length.toLocaleString()}자 원문을 실행기에 보관했습니다. 이 초안은 전송하지 않습니다.</p>
          <details><summary>보관한 초안 원문</summary><pre>{d.body}</pre></details>
          {d.issue&&<p role="status">{d.issue}</p>}
          {["reviewed","parking","uncertain"].includes(d.state)?<button disabled={busy||!selected?.active}
            onClick={()=>void recoverDraft(m,"draft-park",d)}>초안을 보관함으로 옮기고 이 요청 계속</button>:
            d.state==="parked"?<><p>초안 보관 완료 · 같은 요청 번호로 이어갑니다.</p><button disabled={busy}
              onClick={()=>void recoverDraft(m,"draft-restore",d)}>대화가 끝난 뒤 기존 초안 복원</button></>:<p>기존 초안을 입력칸에 복원했습니다.</p>}
        </div>)}
        {m.ownerQuestion&&<div className="direct-result"><strong>{m.to} · {m.ownerQuestion.status==='open'?'내 확인이 필요합니다':'확인 처리 완료'}</strong><p>{m.ownerQuestion.text}</p>
          {m.ownerQuestion.status==="open"?<form className="direct-compose" onSubmit={event=>void answerQuestion(m,event)}>
            <label>내 답변<textarea required value={answers[m.id]||""} disabled={busy||!selected?.active} maxLength={4000}
              onChange={event=>setAnswers(old=>({...old,[m.id]:event.target.value}))}/></label>
            <button className="ops-primary" disabled={busy||!selected?.active||!answers[m.id]?.trim()}>이 에이전트에게 답변</button>
          </form>:<p>내 답변 기록: {m.ownerQuestion.answer}</p>}</div>}
        {m.receipt&&<details><summary>{m.to} 실제 답변 원문</summary><pre>{m.receipt.raw}</pre></details>}
      </article>;
  return <section className="direct-workspace" aria-label="에이전트 직접 협업">
    <header className="direct-toolbar"><div><h2>{selected?.title||"팀에게 한 번에 맡기세요"}</h2>
      <p>{selected?folders.find(f=>f.id===selected.projectId)?.title||selected.projectId:"목표를 말하면 Cue가 일을 나누고, 팀원의 실제 결과를 모아 드립니다."}</p></div>
      {selected?<><button disabled={busy} onClick={toggleActive}>{selected.active?"일시정지":"다시 시작"}</button><a href="#direct">새 협업</a></>:null}</header>
    {issue&&<div className="direct-error" role="alert"><p>{issue}</p><button onClick={()=>setReload(n=>n+1)}>다시 확인</button></div>}
    {!data&&!issue&&<p role="status">실행기에서 대화를 불러오는 중…</p>}
    {selected&&<CollaborationBoard session={selected} messages={messages}/>}
    {selectedSession&&data&&!selected&&<p role="status">이 협업을 찾지 못했습니다. <a href="#direct">전체 협업 보기</a></p>}
    {selected&&messages.some(urgent)&&<section className="direct-messages" aria-label="지금 확인할 요청"><h3>지금 확인할 요청</h3>{messages.filter(urgent).map(messageCard)}</section>}
    {selected&&<details className="direct-history"><summary>팀 원본·승인 기록 <span>{messages.length}건</span></summary>
      <div className="direct-messages" aria-label="실제 전달과 답변 기록">{messages.filter(m=>!urgent(m)).map(messageCard)}</div>
    </details>}
    {(!selectedSession||selected)&&<form className="direct-compose" onSubmit={submit}>
      {!selected&&<><fieldset className="collab-modes" disabled={busy}><legend>어떻게 함께 일할까요?</legend>
        {([['team','알아서 분담','Cue가 업무를 나누고 결과를 취합'],['discussion','함께 토론','팀원의 의견을 비교하고 결론 도출'],['direct','직접 호출','내가 에이전트를 골라 요청']] as const).map(([id,title,description])=><label key={id} className={mode===id?'is-selected':''}>
          <input type="radio" name="collaboration-mode" checked={mode===id} onChange={()=>{setMode(id);if(id!=='direct')setParticipants(old=>[...new Set(['Cue',...old])]);}}/><strong>{title}</strong><small>{description}</small></label>)}
      </fieldset><label>프로젝트<select value={project} onChange={e=>setProject(e.target.value)} disabled={busy}>{folders.map(f=><option key={f.id} value={f.id}>{f.title}</option>)}</select></label>
        <fieldset disabled={busy}><legend>함께 일할 에이전트 {mode!=='direct'&&'· Cue가 조율합니다'}</legend><div className="direct-participants">{data?.agents.map(agent=><label key={agent.id} className={participants.includes(agent.id)?'is-selected':''}>
          <input type="checkbox" checked={participants.includes(agent.id)} disabled={mode!=='direct'&&agent.id==='Cue'} onChange={e=>setParticipants(old=>e.target.checked?[...old,agent.id]:old.filter(id=>id!==agent.id))}/>
          <img src={portrait(agent.id)} alt=""/><span><strong>{agent.id}</strong><small>{healthNames[agent.health.state]}</small></span></label>)}</div>
          {participants.some(id=>data?.agents.some(a=>a.id===id&&['unconfigured','unavailable','paused','limited'].includes(a.health.state)))&&<p className="collab-note">연결이 필요한 팀원에게 배정된 작업은 대기합니다. 연결 가능한 팀원만 선택하면 바로 시작할 수 있어요.</p>}
        </fieldset></>}
      {(selected||mode==='direct')&&<label>요청할 에이전트<select value={to} onChange={e=>setTo(e.target.value)} disabled={busy}>
        {choices.map(id=><option key={id} value={id}>{id}{selected?.coordination&&id==='Cue'?' · 팀 분담과 취합':''}</option>)}</select></label>}
      <label>작업 요청<textarea required maxLength={12000} rows={4} value={body} onChange={e=>setBody(e.target.value)} disabled={busy||selected?.active===false}
        placeholder={mode==='discussion'?'예: 이 기획의 장단점을 각자 검토하고, 의견 차이와 최종 추천안을 정리해 줘.':'예: 출시 준비를 팀원끼리 나눠서 조사·기획·검토하고, 최종 실행안을 정리해 줘.'}/></label>
      <button className="ops-primary" disabled={busy||!data||!body.trim()||!choices.length||!choices.includes(!selected&&mode!=='direct'?'Cue':to)||!selected&&mode!=='direct'&&participants.length<2||selected?.active===false}>{busy?"요청 확인 중…":selected?"작업 요청 보내기":mode==='discussion'?'팀 토론 시작':mode==='team'?'Cue에게 팀 작업 맡기기':'협업 시작'}</button>
    </form>}
    {!selectedSession&&!!data?.sessions.length&&<section className="collab-recents"><header><h3>프로젝트별 작업실</h3><label>프로젝트 필터<select aria-label="협업 프로젝트 필터" value={projectFilter} onChange={e=>setProjectFilter(e.target.value)}><option value="all">전체 프로젝트</option>{folders.map(f=><option key={f.id} value={f.id}>{f.title}</option>)}</select></label></header>
      <nav className="direct-sessions" aria-label="프로젝트별 협업">{data.sessions.filter(s=>projectFilter==='all'||s.projectId===projectFilter).slice().reverse().map(s=><a href={'#direct/'+s.id} key={s.id}>
        <span>{folders.find(f=>f.id===s.projectId)?.title||s.projectId}</span><strong>{s.title}</strong><small>{s.coordination?.mode==='team'?'팀 분담':s.coordination?.mode==='discussion'?'팀 토론':'직접 협업'} · {s.active?'열린 대화':'일시정지'}</small></a>)}</nav>
    </section>}
    {!!data?.metrics.length&&<details className="direct-verification"><summary>방향별 연결 검증 · 실제 회신 {data.metrics.filter(m=>m.received>0).length}/{data.metrics.length}</summary>
      <p>아직 실제 회신이 없는 방향은 미검증입니다.</p><ul>{data.metrics.map(m=><li key={m.from+":"+m.to}><span>{m.from} → {m.to}</span><span>{m.received?`회신 ${m.received}건` : "미검증"}</span></li>)}</ul></details>}
  </section>;
}

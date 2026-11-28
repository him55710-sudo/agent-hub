"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import type { BusMessage, BusSession } from "@/lib/agent-message-bus";
import type { AgentHealth } from "@/lib/agent-registry";
import type {SavedBrowserDraft} from "@/lib/browser-draft-recovery";
import { portrait } from "@/lib/discussion";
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
  const [answers,setAnswers]=useState<Record<string,string>>({});
  const answerIds=useRef<Record<string,{body:string;id:string}>>({});
  const draftIds=useRef<Record<string,string>>({});
  const pending=useRef<{signature:string;sessionId:string;messageId:string}|undefined>(undefined);
  const selected=data?.sessions.find(s=>s.id===selectedSession);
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
    const payload={sessionId:selectedSession,project,to,body,participants};
    const signature=JSON.stringify(payload);
    try {
      if (!pending.current) {try {pending.current=JSON.parse(sessionStorage.getItem("autoss-direct-pending")||"null")||undefined;}catch{}}
      if (pending.current?.signature!==signature) pending.current={signature,sessionId:selectedSession||crypto.randomUUID(),messageId:crypto.randomUUID()};
      const ids=pending.current!; sessionStorage.setItem("autoss-direct-pending",JSON.stringify(ids));
      if (!selectedSession) await post({action:"create",id:ids.sessionId,projectId:project,title:body.trim().split("\n")[0].slice(0,80),participants});
      await post({action:"message",sessionId:ids.sessionId,to,body,id:ids.messageId});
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
  return <section className="direct-workspace" aria-label="에이전트 직접 협업">
    <header className="direct-toolbar"><div><h2>{selected?.title||"직접 협업"}</h2>
      <p>{selected?folders.find(f=>f.id===selected.projectId)?.title||selected.projectId:"프로젝트를 고르고 첫 요청을 맡길 에이전트를 선택하세요."}</p></div>
      {selected?<><button disabled={busy} onClick={toggleActive}>{selected.active?"일시정지":"다시 시작"}</button><a href="#direct">새 협업</a></>:null}</header>
    {issue&&<div className="direct-error" role="alert"><p>{issue}</p><button onClick={()=>setReload(n=>n+1)}>다시 확인</button></div>}
    {!data&&!issue&&<p role="status">실행기에서 대화를 불러오는 중…</p>}
    {!!data?.agents.length&&<div className="direct-agents">{data.agents.map(agent=><div key={agent.id}>
      <img src={portrait(agent.id)} alt=""/><span><strong>{agent.id}</strong><small>{healthNames[agent.health.state]}</small></span></div>)}</div>}
    {!selectedSession&&!!data?.sessions.length&&<nav className="direct-sessions" aria-label="프로젝트별 협업">{data.sessions.slice().reverse().map(s=><a href={"#direct/"+s.id} key={s.id}>
      <span>{folders.find(f=>f.id===s.projectId)?.title||s.projectId}</span><strong>{s.title}</strong><small>{s.active?"열린 대화":"일시정지"}</small></a>)}</nav>}
    {selectedSession&&data&&!selected&&<p role="status">이 협업을 찾지 못했습니다. <a href="#direct">전체 협업 보기</a></p>}
    {selected&&<div className="direct-messages" aria-label="실제 전달과 답변 기록">
      {!data?.messages?.length&&<p className="hub-empty">첫 요청을 보내면 이곳에 전달 상태와 실제 답변이 남습니다.</p>}
      {data?.messages?.map(m=><article className={"direct-message"+(m.from==="owner"?" direct-owner":"")} key={m.id}>
        <header><strong>{m.control?"autoss · 전달 알림":m.from==="owner"?"나":m.from} → {m.to}</strong><span>{deliveryNames[m.delivery]}</span></header>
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
          {["reviewed","parking","uncertain"].includes(d.state)?<button disabled={busy||!selected.active}
            onClick={()=>void recoverDraft(m,"draft-park",d)}>초안을 보관함으로 옮기고 이 요청 계속</button>:
            d.state==="parked"?<><p>초안 보관 완료 · 같은 요청 번호로 이어갑니다.</p><button disabled={busy}
              onClick={()=>void recoverDraft(m,"draft-restore",d)}>대화가 끝난 뒤 기존 초안 복원</button></>:<p>기존 초안을 입력칸에 복원했습니다.</p>}
        </div>)}
        {m.ownerQuestion&&<div className="direct-result"><strong>{m.to} · 내 확인이 필요합니다</strong><p>{m.ownerQuestion.text}</p>
          {m.ownerQuestion.status==="open"?<form className="direct-compose" onSubmit={event=>void answerQuestion(m,event)}>
            <label>내 답변<textarea required value={answers[m.id]||""} disabled={busy||!selected.active} maxLength={4000}
              onChange={event=>setAnswers(old=>({...old,[m.id]:event.target.value}))}/></label>
            <button className="ops-primary" disabled={busy||!selected.active||!answers[m.id]?.trim()}>이 에이전트에게 답변</button>
          </form>:<p>내 답변 기록: {m.ownerQuestion.answer}</p>}</div>}
        {m.receipt&&<details><summary>{m.to} 실제 답변 원문</summary><pre>{m.receipt.raw}</pre></details>}
        {m.from==="owner"&&m.answer&&<div className="direct-result"><strong>{m.to} · 최종 답변</strong><p>{m.answer}</p></div>}
      </article>)}
    </div>}
    {(!selectedSession||selected)&&<form className="direct-compose" onSubmit={submit}>
      {!selected&&<><label>프로젝트<select value={project} onChange={e=>setProject(e.target.value)} disabled={busy}>{folders.map(f=><option key={f.id} value={f.id}>{f.title}</option>)}</select></label>
        <fieldset disabled={busy}><legend>함께 일할 에이전트</legend><div className="direct-participants">{data?.agents.map(agent=><label key={agent.id}>
          <input type="checkbox" checked={participants.includes(agent.id)} onChange={e=>setParticipants(old=>e.target.checked?[...old,agent.id]:old.filter(id=>id!==agent.id))}/>{agent.id}</label>)}</div></fieldset></>}
      <label>요청할 에이전트<select value={to} onChange={e=>setTo(e.target.value)} disabled={busy}>
        {choices.map(id=><option key={id} value={id}>{id}</option>)}</select></label>
      <label>작업 요청<textarea required maxLength={12000} rows={4} value={body} onChange={e=>setBody(e.target.value)} disabled={busy||selected?.active===false}
        placeholder="필요한 동료에게 질문하며 진행할 작업을 적어 주세요."/></label>
      <button className="ops-primary" disabled={busy||!body.trim()||!choices.includes(to)||selected?.active===false}>{busy?"요청 확인 중…":selected?"요청 보내기":"협업 시작"}</button>
    </form>}
    {!!data?.metrics.length&&<details className="direct-verification"><summary>방향별 연결 검증 · 실제 회신 {data.metrics.filter(m=>m.received>0).length}/{data.metrics.length}</summary>
      <p>아직 실제 회신이 없는 방향은 미검증입니다.</p><ul>{data.metrics.map(m=><li key={m.from+":"+m.to}><span>{m.from} → {m.to}</span><span>{m.received?`회신 ${m.received}건` : "미검증"}</span></li>)}</ul></details>}
  </section>;
}

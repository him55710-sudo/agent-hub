"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { AndroidConfig, AndroidJob } from "@/lib/android-bridge";
import type { AndroidNote } from "@/lib/android-notion";
import type { AndroidRole } from "@/lib/android-conversations";
import "./native-services.css";

export type NativeChatSnapshot = { connected: boolean; detail: string; config: AndroidConfig; jobs: AndroidJob[]; notes?: Record<string, AndroidNote>;busy?:boolean };
const stateLabel = (job: AndroidJob) => job.state === "reply" ? "실제 앱 답변 수신" : job.state === "submitted" ? "앱 전송 확인 · 답변 대기" : job.state === "prepared" ? "앱 초안 준비" : "전송 상태 확인 필요";

export default function NativeChat({ role,compact=false,onSnapshot }: { role: AndroidRole;compact?:boolean;onSnapshot?:(snapshot:NativeChatSnapshot)=>void }) {
  const [snapshot, setSnapshot] = useState<NativeChatSnapshot>(), [body, setBody] = useState(""), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const [limit,setLimit]=useState(12),log=useRef<HTMLDivElement>(null);
  const request = useRef<{ id: string; body: string } | undefined>(undefined);
  const refresh = useCallback(async (signal?:AbortSignal) => {
    const response = await fetch("/api/android-bridge?role=" + encodeURIComponent(role), { cache: "no-store",signal });
    const data = await response.json();
    if (!response.ok) throw Error(data.error || "앱 연결 상태를 읽지 못했습니다.");
    return data as NativeChatSnapshot;
  }, [role]);
  useEffect(() => {
    let alive = true,pending=false;const controller=new AbortController();
    const read = async () => {if(pending)return;pending=true;try{const data=await refresh(controller.signal);if(alive){setSnapshot(data);onSnapshot?.(data);}}catch{}finally{pending=false;}};
    void read();
    const timer = setInterval(() => { if (!document.hidden) void read(); }, 6000);
    return () => { alive = false;controller.abort(); clearInterval(timer); };
  }, [refresh,onSnapshot]);
  useEffect(()=>{try{setBody(sessionStorage.getItem("autoss:native-draft:"+role)||"");}catch{}},[role]);
  async function act(payload: object) {
    setBusy(true); setError("");
    try {
      const response = await fetch((payload as {action:string}).action==="send" ? "/api/projects" : "/api/android-bridge", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify((payload as {action:string}).action==="send" ? {action:"start",id:(payload as {id:string}).id,project:"hub",mode:"connected",roles:[role],brief:(payload as {body:string}).body} : payload) });
      const result = await response.json();
      if (!response.ok) throw Error(result.error || "앱 요청 상태를 확인하세요.");
      const next=await refresh();setSnapshot(next);onSnapshot?.(next);
      return result as { job: AndroidJob };
    } catch (error) { setError((error as Error).message); }
    finally { setBusy(false); }
  }
  const app = snapshot?.config.apps[role];
  const jobs = snapshot?.jobs.filter(job => job.role === role) || [];
  const latest=jobs.at(-1);
  useEffect(()=>{if(compact&&log.current)log.current.scrollTop=log.current.scrollHeight;},[compact,latest?.id,latest?.reply]);
  return <section className={"native-chat ops-card"+(compact?" native-chat-compact":"")} aria-label={`실제 ${role} 앱 대화`}>
    <header><div><span className="kicker">ACTUAL APP</span><h2>실제 {role}와 1:1 대화</h2></div><span className="native-chat-status">{snapshot?.connected && app?.send ? "앱 채팅 연결됨" : "연결 확인 중"}</span></header>
    <p className="ops-meta">요청은 연결한 기기의 실제 앱에 입력됩니다. 확인한 답변은 Notion 운영 기록에 저장합니다.</p>
    {!app?.send && <p>{snapshot?.detail || "연결 상태를 불러오는 중…"} <a href="#services">앱 연결 확인 →</a></p>}
    <div className="native-chat-log" aria-live="polite" ref={log}>
      {compact&&jobs.length>limit&&<button type="button" className="desk-history" onClick={()=>setLimit(value=>value+20)}>이전 대화 더 보기</button>}
      {!jobs.length && <p className="library-empty">첫 요청을 보내면 이곳에 원문과 실제 답변이 함께 표시됩니다.</p>}
      {(compact?jobs.slice(-limit):jobs).map(job => <article key={job.id} className="native-chat-exchange">
        <div className="native-chat-owner"><small>{job.origin ? "Hub 전달 · " + (job.origin.from === "Cue" ? "Cue 배정" : job.origin.from === "team" ? "팀 회신 취합" : "프로젝트 요청") : "나"} · {new Date(job.at).toLocaleString("ko-KR")}</small>{job.origin ? <details><summary>{job.origin.title} · 실제 전달문 보기</summary><p>{job.body}</p></details> : <p>{job.body}</p>}</div>
        <div className="native-chat-reply"><small>{role} · {stateLabel(job)}</small>{job.reply ? <p>{job.reply}</p> : <p className="ops-meta">{job.detail}</p>}</div>
        <details><summary>전송 근거와 기록</summary><p>요청 ID: {job.id}</p><p>실행 앱: {job.device?.package || app?.package}</p><p>{job.replyAt ? "답변 확인: " + new Date(job.replyAt).toLocaleString("ko-KR") : "서비스의 실제 응답을 기다리고 있습니다."}</p>
          <details><summary>실제 앱에 전달한 원문</summary><pre>{job.wireText}</pre></details>
          {job.reply && <p>Notion: {snapshot?.notes?.[job.id]?.state === "saved" ? "자동 기록 완료" : snapshot?.notes?.[job.id]?.state === "retry" ? "연결 복구 후 자동 재시도" : "자동 기록 대기"}</p>}
          {job.state === "prepared" && <button disabled={busy || !app?.send} onClick={() => void act({ action: "submit", id: job.id })}>준비한 요청 전송</button>}
          <button disabled={busy || !snapshot?.connected} onClick={() => void act({ action: "reply", id: job.id })}>앱에서 답변 다시 확인</button>
        </details>
      </article>)}
    </div>
    <form onSubmit={event => {
      event.preventDefault();
      const text = body.trim();
      if (!text || busy) return;
      if (!request.current || request.current.body !== text) request.current = { id: crypto.randomUUID(), body: text };
      void act({ action: "send", id: request.current.id, role, body: text }).then(result => {
        if (result) { setBody("");try{sessionStorage.removeItem("autoss:native-draft:"+role);}catch{} request.current = undefined; }
      });
    }}>
      <label htmlFor={`native-message-${role}`}>{role}에게 보낼 내용</label>
      <textarea id={`native-message-${role}`} value={body} onChange={event => {setBody(event.target.value);try{sessionStorage.setItem("autoss:native-draft:"+role,event.target.value);}catch{}}} maxLength={2000} required placeholder="실제 앱에서 수행할 일을 입력하세요." />
      <button className="ops-primary" disabled={busy || !body.trim() || !snapshot?.connected || !app?.send}>{busy ? "앱에서 확인 중…" : `실제 ${role}에게 보내기`}</button>
    </form>
    {error && <p role="alert" className="hub-alert">{error}</p>}
  </section>;
}

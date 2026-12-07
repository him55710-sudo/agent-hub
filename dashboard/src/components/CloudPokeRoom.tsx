"use client";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type { CloudJob } from "@/lib/cloud-poke-protocol";
import "./cloud-poke.css";

const labels: Record<CloudJob["state"], string> = { sending: "전달 확인 중", waiting: "답변 기다리는 중", approval: "내 확인 필요", completed: "최종 결과 도착", uncertain: "전달 결과 확인 필요", failed: "연결 확인 필요" };
const jobLabel = (job: CloudJob) => job.decision ? "답변 전달됨" : labels[job.state];
async function api(body?: object, id?: string) {
  const response = await fetch("/api/hosted/poke" + (id ? "?id=" + encodeURIComponent(id) : ""), body ?
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : { cache: "no-store" });
  const value = await response.json();
  if (!response.ok) throw Error(value.error || "서버 연결을 확인하세요.");
  return value;
}
export default function CloudPokeRoom() {
  const [jobs, setJobs] = useState<CloudJob[]>([]), [selected, setSelected] = useState<CloudJob>();
  const [ready, setReady] = useState(false), [loaded, setLoaded] = useState(false), [busy, setBusy] = useState(false);
  const [connected, setConnected] = useState(false);
  const [storage, setStorage] = useState<"gateway" | "blob">("gateway");
  const [project, setProject] = useState("일반"), [prompt, setPrompt] = useState(""), [decision, setDecision] = useState("");
  const [error, setError] = useState("");
  // Retain an operation UUID across network failures; pressing again checks the same request.
  const sendAttempt = useRef<{ id: string; project: string; prompt: string } | undefined>(undefined);
  const answerAttempt = useRef<{ id: string; decisionId: string; text: string } | undefined>(undefined);
  const reload = useCallback(async () => {
    try { const value = await api(); setReady(value.ready); setStorage(value.storage); setConnected(value.connected); setJobs(value.jobs); setLoaded(true); setError(""); }
    catch (err) { setError((err as Error).message); }
  }, []);
  useEffect(() => { void reload(); }, [reload]);
  useEffect(() => { const refresh = () => { if (!document.hidden) void reload(); }; document.addEventListener("visibilitychange", refresh); return () => document.removeEventListener("visibilitychange", refresh); }, [reload]);
  useEffect(() => {
    if (!selected || !["sending", "waiting", "uncertain"].includes(selected.state)) return;
    let stopped = false, reads = 0;
    const poll = async () => {
      if (document.visibilityState !== "visible") return;
      // Provider callbacks keep working with the page closed. Bound browser reads on the free store.
      if (++reads > 25) { window.clearInterval(timer); setError("자동 화면 확인을 잠시 멈췄습니다. 새로고침으로 회신을 확인하세요. 서버 수신은 계속됩니다."); return; }
      try { const value = await api(undefined, selected.id); if (!stopped && value.job) { setSelected(value.job); setError(""); } }
      catch { if (!stopped) setError("회신 확인이 지연되고 있습니다. 저장된 요청은 자동으로 다시 보내지 않습니다."); }
    };
    const timer = window.setInterval(() => void poll(), 12000);
    return () => { stopped = true; window.clearInterval(timer); };
  }, [selected?.id, selected?.state]);
  async function send(event: FormEvent) {
    event.preventDefault(); if (busy || !prompt.trim() || !project.trim()) return;
    setBusy(true); setError("");
    const previous = sendAttempt.current;
    const attempt = previous?.project === project.trim() && previous.prompt === prompt.trim() ? previous :
      { id: crypto.randomUUID(), project: project.trim(), prompt: prompt.trim() };
    sendAttempt.current = attempt;
    try { const value = await api({ action: "send", ...attempt }); setSelected(value.job); setPrompt(""); sendAttempt.current = undefined; await reload(); }
    catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  }
  async function answer(text: string) {
    if (!selected || busy || !text.trim()) return;
    setBusy(true); setError("");
    const previous = answerAttempt.current;
    const attempt = selected.decision ? { id: selected.id, decisionId: selected.decision.id, text: selected.decision.text } :
      previous?.id === selected.id && previous.text === text ? previous : { id: selected.id, decisionId: crypto.randomUUID(), text };
    answerAttempt.current = attempt;
    try { const value = await api({ action: "answer", ...attempt }); setSelected(value.job); setDecision(""); answerAttempt.current = undefined; await reload(); }
    catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  }
  const shown = selected ? jobs.map(job => job.id === selected.id ? selected : job) : jobs;
  const projects = Array.from(new Set(shown.map(job => job.project)));
  return <section className="cloud-room">
    <header className="cloud-intro"><div><span className="cloud-tag">Poke API · MCP 회신</span><h2>Poke와 대화</h2><p>{storage === "gateway" ? "기록은 연결된 노트북에 보관합니다. 노트북과 autoss가 켜져 있어야 대화할 수 있습니다." : "요청 · 확인 질문 · 최종 결과를 서버에 보관합니다. 이 대화는 노트북 실행기를 거치지 않습니다."}</p></div><img src="/agents/poke.png" alt="" /></header>
    <p className="cloud-scope">현재 서버 직접 대화는 Poke에 적용됩니다. Cue·Vooy·Pickle·Instinct·Dot의 앱 연결은 노트북 실행 상태를 따릅니다.</p>
    {loaded && ready && !connected && <div className="cloud-scope"><b>Poke에서 한 번 연결해 주세요.</b><p>회신 전용 연결 정보가 채워진 화면이 열립니다. Create Integration을 누른 뒤 이 화면으로 돌아오세요. 파일·메일을 읽거나 사용자 승인을 대신하는 도구는 없습니다.</p><a href="/api/hosted/poke-connect" target="_blank" rel="noreferrer">Poke 연결 설정 열기 ↗</a> <button onClick={() => void reload()}>연결 확인</button></div>}
    {error && <div className="cloud-error" role="alert">{error} <button onClick={() => void reload()}>다시 확인</button></div>}
    <div className="cloud-layout"><aside className="cloud-history"><div className="cloud-history-head"><b>프로젝트 대화</b><button onClick={() => { setSelected(undefined); setDecision(""); }}>＋ 새 요청</button></div>
      {!loaded && !error && <p role="status">저장된 대화를 불러오는 중…</p>}
      {projects.map(name => <section key={name}><h3>{name}</h3>{shown.filter(job => job.project === name).map(job => <button key={job.id} aria-pressed={selected?.id === job.id} onClick={() => { setSelected(job); setDecision(""); }}><b>{job.prompt.slice(0, 52)}</b><small>{jobLabel(job)}</small></button>)}</section>)}
      {loaded && !jobs.length && <p>첫 요청을 보내면 프로젝트별로 기록됩니다.</p>}
    </aside><div className="cloud-conversation">
      {selected ? <><header className="cloud-thread-head"><div><small>{selected.project}</small><h3>{jobLabel(selected)}</h3></div><button onClick={async () => { try { const value = await api(undefined, selected.id); setSelected(value.job); } catch (err) { setError((err as Error).message); } }}>새로고침</button></header>
        <article className="cloud-message owner"><small>나 · {new Date(selected.created).toLocaleString("ko-KR")}</small><p>{selected.prompt}</p></article>
        {selected.events.map(event => <article className={"cloud-message " + event.kind} key={event.id}><small>Poke · {event.kind === "approval" ? "확인 질문" : event.kind === "final" ? "최종 결과" : "작업 현황"}</small><p>{event.text}</p><time>{new Date(event.at).toLocaleString("ko-KR")}</time></article>)}
        {!selected.events.length && <p className="cloud-wait" role="status">{labels[selected.state]}{["sending", "waiting"].includes(selected.state) && " · 실제 회신이 도착하면 표시됩니다."}</p>}
        {selected.issue && <p className="cloud-error">{selected.issue}</p>}
        {selected.bus && <p className="cloud-scope"><a href={"#direct/"+selected.bus.sessionId}>이 작업의 프로젝트 대화·승인 열기 ↗</a></p>}
        {selected.state === "approval" && !selected.bus && !selected.decision && <form className="cloud-approval" onSubmit={e => { e.preventDefault(); void answer(decision); }}><label>이 질문에 답하기<textarea value={decision} maxLength={4000} onChange={e => setDecision(e.target.value)} placeholder="범위를 정해 승인하거나 변경할 내용을 알려주세요." /></label><div><button type="button" disabled={busy} onClick={() => void answer("거절합니다. 질문한 작업을 실행하지 말고 중단 결과를 알려주세요.")}>거절하고 결과 받기</button><button disabled={busy || !decision.trim()}>{busy ? "전달 확인 중…" : "답변 전달"}</button></div></form>}
        {selected.decision && <article className="cloud-message owner"><small>내 결정</small><p>{selected.decision.text}</p><button disabled={busy} onClick={() => { const child = jobs.find(job => job.id === selected.decision!.child); if (child) setSelected(child); else void answer(selected.decision!.text); }}>이어지는 대화 보기 · 복구</button></article>}
        <details className="cloud-proof"><summary>원본 수신 근거</summary><p>요청 {selected.id}</p><p>서버 MCP에서 인증한 Poke 회신 {selected.events.length}건</p><p>API 접수는 완료 회신과 구분합니다.</p></details>
      </> : <div className="cloud-new"><h3>어떤 일을 맡길까요?</h3><p>프로젝트 이름을 정하고 자연어로 요청하세요.</p></div>}
      <form className="cloud-compose" onSubmit={send}><label>프로젝트<input value={project} maxLength={160} onChange={e => setProject(e.target.value)} list="cloud-projects" /></label><datalist id="cloud-projects">{projects.map(name => <option key={name} value={name} />)}</datalist><label className="cloud-prompt">Poke에게 요청<textarea value={prompt} maxLength={12000} rows={3} onChange={e => setPrompt(e.target.value)} placeholder="작업을 요청하거나 이어서 질문하세요." /></label><button disabled={!loaded || !ready || !connected || busy || !prompt.trim() || !project.trim()}>{busy ? "전달 확인 중…" : "보내기 ↑"}</button>{loaded && !ready && <small>서버 연결을 준비 중입니다. 설정이 끝나면 요청할 수 있습니다.</small>}</form>
    </div></div>
  </section>;
}

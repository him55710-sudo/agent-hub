"use client";

import { signOut } from "next-auth/react";
import { useEffect, useState, type FormEvent } from "react";
import {
  studioCanWork, studioConnectionWindow, studioPhases, studioTeamLimit,
  type StudioAgent, type StudioBuiltin, type StudioDriver, type StudioHealth, type StudioRun, type StudioSnapshot,
} from "@/lib/studio-contract";
import { studioProviderSetup } from "@/lib/studio-providers";
import { contestGoal } from "@/lib/studio-contest";

const phases = { work: "독립 작업", review: "동료 검토", final: "최종 정리" };
const runStates = { running: "실행 중", paused: "일시정지", done: "완료", blocked: "확인 필요", partial: "일부 미응답 · 종료" };
const jobStates = { queued: "대기 중", leased: "실행기에 전달", done: "회신 완료", blocked: "확인 필요", "timed-out": "기한 내 미응답" };
const healthLabels: Record<StudioHealth, string> = {
  ready: "작업 가능", unobserved: "실행기 연결 · 앱 확인 대기", unconfigured: "서비스 연결 필요",
  paused: "서비스 일시정지", unavailable: "서비스 또는 실행기 오류", limited: "사용량 제한",
};
const clock = new Intl.DateTimeFormat("ko-KR", { dateStyle: "medium", timeStyle: "short" });

async function studioRequest<T>(path: string, body?: object, signal?: AbortSignal): Promise<T> {
  const deadline = AbortSignal.timeout(12_000);
  const response = await fetch("/api/studio" + path, {
    method: body ? "POST" : "GET",
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
    cache: "no-store",
  });
  if (response.status === 401) window.location.replace("/login");
  const data = await response.json();
  if (!response.ok) throw Error(data.error || "요청을 처리할 수 없습니다.");
  return data;
}

export default function StudioWorkspace({ inviteAdmin = false }: { inviteAdmin?: boolean }) {
  const [snapshot, setSnapshot] = useState<StudioSnapshot>();
  const [selected, setSelected] = useState("");
  const [roles, setRoles] = useState<Partial<Record<StudioAgent, string>>>({});
  const [title, setTitle] = useState("");
  const [goal, setGoal] = useState("");
  const [kind, setKind] = useState<"contest" | "general">("contest");
  const [official, setOfficial] = useState("");
  const [deadline, setDeadline] = useState("");
  const [pair, setPair] = useState<{ agent: StudioAgent; token: string; driver: StudioDriver }>();
  const [newName, setNewName] = useState("");
  const [newModel, setNewModel] = useState("");
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [issue, setIssue] = useState("");
  const [syncIssue, setSyncIssue] = useState("");
  const [reload, setReload] = useState(0);
  const [deleteConfirmation, setDeleteConfirmation] = useState("");
  const [deletingRun, setDeletingRun] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    let checking = false;
    async function refresh() {
      if (checking || document.hidden || controller.signal.aborted) return;
      checking = true;
      try {
        setSnapshot(await studioRequest<StudioSnapshot>(selected ? "?run=" + encodeURIComponent(selected) : "", undefined, controller.signal));
        setSyncIssue("");
      } catch (error) {
        if (!controller.signal.aborted) setSyncIssue(error instanceof Error ? error.message : "연결을 확인해 주세요.");
      } finally { checking = false; }
    }
    void refresh();
    const timer = setInterval(() => void refresh(), 3500);
    document.addEventListener("visibilitychange", refresh);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", refresh); controller.abort(); };
  }, [selected, reload]);

  const run = snapshot?.runs.find(item => item.id === selected) ?? snapshot?.runs[0];
  const agents = snapshot?.agents ?? [];
  const members = agents.filter(agent => roles[agent.id] !== undefined).map(({ id }) => ({ agent: id, role: roles[id]! }));
  const connectionFor = (agent: StudioAgent) => snapshot?.connections.find(c => c.agent === agent);
  const freshHealth = (agent: StudioAgent) => {
    const connection = connectionFor(agent);
    return snapshot && !syncIssue && connection?.seenAt != null &&
      snapshot.asOf - connection.seenAt <= studioConnectionWindow ? connection.health : undefined;
  };
  const connectionLabel = (agent: StudioAgent) => {
    const health = freshHealth(agent);
    return health ? healthLabels[health] : connectionFor(agent) ? "실행기 연결 대기" : "연결 필요";
  };
  const isAvailable = (agent: StudioAgent) => {
    const health = freshHealth(agent);
    return !!health && studioCanWork(health);
  };
  const onlineCount = agents.filter(agent => isAvailable(agent.id)).length;
  const labelFor = (id: StudioAgent) => run?.members.find(member => member.agent === id)?.name ??
    agents.find(agent => agent.id === id)?.name ?? id;
  const finalReceipts = run?.jobs.flatMap(job => job.phase === "final" && job.result ? [Date.parse(job.result.receivedAt)] : []) ?? [];
  const completedAt = run && ["done", "partial"].includes(run.state) && finalReceipts.length ? Math.max(...finalReceipts) : undefined;
  const canStart = members.filter(m => isAvailable(m.agent)).length >= 2 &&
    members.every(m => m.role.trim() && connectionFor(m.agent));
  async function act(fn: () => Promise<void>) {
    if (busy) return;
    setBusy(true); setIssue("");
    try { await fn(); setReload(value => value + 1); }
    catch (error) { setIssue(error instanceof Error ? error.message : "요청 상태를 확인해 주세요."); }
    finally { setBusy(false); }
  }
  function start(event: FormEvent) {
    event.preventDefault();
    if (!canStart) return;
    void act(async () => {
      const brief = kind === "contest" ? contestGoal(official, deadline, goal) : goal;
      const fingerprint = JSON.stringify([title, brief, members]);
      const startKey = "autoss-studio-start:" + (snapshot?.workspace?.id ?? "new");
      const saved = sessionStorage.getItem(startKey);
      let previous;
      try { previous = saved ? JSON.parse(saved) : undefined; } catch { sessionStorage.removeItem(startKey); }
      const id = previous?.fingerprint === fingerprint ? previous.id : crypto.randomUUID();
      sessionStorage.setItem(startKey, JSON.stringify({ fingerprint, id }));
      const result = await studioRequest<{ run: StudioRun }>("", { action: "start", id, title, goal: brief, members });
      sessionStorage.removeItem(startKey);
      setSelected(result.run.id);
      setTitle(""); setGoal(""); setOfficial(""); setDeadline("");
    });
  }
  function toggleMember(agent: StudioAgent, checked: boolean) {
    setRoles(current => {
      const next = { ...current };
      if (checked) next[agent] = "";
      else delete next[agent];
      return next;
    });
  }
  function addAgent(event: FormEvent) {
    event.preventDefault();
    void act(async () => {
      await studioRequest("", { action: "add-local-agent", name: newName, model: newModel });
      setNewName(""); setNewModel("");
    });
  }
  return <main className="studio-shell">
    <header className="studio-top">
      <a href="/studio"><img src="/brand/autoss.webp" alt="" width="32" height="32" /> <span>AUTOSS Studio</span></a>
      <nav className="studio-nav" aria-label="워크스페이스">
        <a href="#studio-connect">계정 연결</a><a href="#studio-team">팀 · 목표</a><a href="#studio-runs">작업 기록</a><a href="/studio/setup">처음 연결하기</a><a href="/help">도움말</a>{inviteAdmin && <a href="/studio/invite">초대권 관리</a>}
      </nav>
      <button type="button" onClick={() => void signOut({ callbackUrl: "/login" })}>로그아웃</button>
    </header>
    {snapshot?.workspace && <form className="studio-workspace-name" onSubmit={event => {
      event.preventDefault();
      const name = new FormData(event.currentTarget).get("workspace-name");
      void act(async () => { const result = await studioRequest<{workspace: NonNullable<StudioSnapshot["workspace"]>}>("", {action:"rename-workspace",name}); setSnapshot(current => current ? {...current,workspace:result.workspace} : current); });
    }}><label htmlFor="studio-workspace-name">내 작업실</label><input id="studio-workspace-name" name="workspace-name" key={snapshot.workspace.name} defaultValue={snapshot.workspace.name} required maxLength={40}/><button disabled={busy} type="submit">이름 저장</button></form>}
    {snapshot && <details className="studio-card studio-management"><summary>작업실 관리 · 기록 내보내기와 삭제</summary>
      <p><a href="/api/studio?download=workspace" download>내 작업실 기록 내려받기 (JSON) ↗</a></p>
      <p>전체 목표와 회신을 내려받습니다. 연결 코드와 실행 권한은 파일에 포함하지 않습니다.</p>
      <form onSubmit={event => { event.preventDefault(); if (deleteConfirmation !== "삭제") return; void act(async () => {
        await studioRequest("", { action: "delete-workspace", confirm: "DELETE" });
        await signOut({ callbackUrl: "/welcome" });
      }); }}>
        <label>작업실 기록과 실행기 연결을 모두 삭제하려면 ‘삭제’를 입력하세요.<input className="studio-text" value={deleteConfirmation} onChange={event=>setDeleteConfirmation(event.target.value)} autoComplete="off" /></label>
        <p>삭제하면 복구할 수 없습니다. 이미 다른 서비스에 전달된 내용은 해당 서비스에서 별도로 관리하세요.</p>
        <button type="submit" disabled={busy || deleteConfirmation !== "삭제"}>작업실 기록·연결 삭제</button>
      </form>
    </details>}
    <section className="studio-hero">
      <h1>내 공모전 작업실</h1>
      <p>공고를 넣고, 자격 검토부터 출품작 초안과 동료 검토까지 팀에 맡기세요. 제출 전 확인할 항목과 실제 회신은 작업 기록에 남습니다.</p>
      <a className="studio-primary" href={onlineCount >= 2 ? "#studio-team" : "#studio-connect"}>
        {onlineCount >= 2 ? "팀 구성하기" : "에이전트 연결하기"}
      </a>
    </section>
    {snapshot && !snapshot.runs.some(item => item.state === "done" || item.state === "partial") && <section className="studio-card studio-onboarding" aria-label="첫 작업 시작 안내">
      <header><h2>첫 작업까지, 세 단계</h2><p>연결과 진행 상태에 따라 준비가 끝난 항목을 확인합니다.</p></header>
      <ol>
        <li><span className="studio-step-number">01 · {snapshot.connections.some(c => c.seenAt !== null) ? "연결 확인" : "준비하기"}</span><strong>PC 실행 환경 준비</strong><small>Hub를 설치하거나 내 Ollama 모델의 실행기를 준비하세요.</small><a href="/studio/setup">설치·연결 안내 ↗</a></li>
        <li><span className="studio-step-number">02 · {Math.min(onlineCount,2)}/2</span><strong>팀원 두 명 연결</strong><small>내 계정의 에이전트를 골라 로그인하고 연결 코드를 발급하세요.</small><a href="#studio-connect">에이전트 연결 ↗</a></li>
        <li><span className="studio-step-number">03 · {snapshot.runs.length ? "진행 중" : "첫 목표"}</span><strong>첫 공모전 준비</strong><small>공식 공고와 마감을 입력하고 참가 자격 검토와 제출물 초안을 맡겨 보세요.</small><button type="button" onClick={() => {
          setKind("contest"); setGoal("심사 기준에 맞는 출품 아이디어 3개와 추천안 1개, 필요한 제출물·준비 순서, 누락된 필수 항목 목록을 정리해 줘.");
          const available=agents.filter(agent=>isAvailable(agent.id)).slice(0,2);
          if(available.length===2)setRoles(Object.fromEntries(available.map((agent,index)=>[agent.id,index===0?"공식 규정과 참가 자격 대조":"심사 기준과 출품 아이디어 검토"])));
          window.location.hash="studio-team";
        }}>예시로 목표 채우기</button></li>
      </ol>
    </section>}
    {syncIssue && <p className="studio-notice" role="status">{syncIssue}</p>}
    {issue && <p className="studio-notice" role="alert">{issue}</p>}
    <section id="studio-connect" className="studio-card studio-accounts">
      <header>
        <h2>에이전트 계정 연결</h2>
        <p>공식 서비스에서 가입·로그인한 뒤, PC나 상시 서버의 실행기를 연결하세요.</p>
      </header>
      {snapshot && <p className="studio-connection-count" role="status">작업 배정 가능 {onlineCount}개</p>}
      {!snapshot && !syncIssue && <p role="status">연결 목록을 불러오는 중…</p>}
      <div className="studio-account-grid">
        {agents.map(agent => {
          const linked = connectionFor(agent.id);
          const setup = agent.driver === "hub" ? studioProviderSetup[agent.id as StudioBuiltin] : undefined;
          return <details className="studio-account" key={agent.id}>
            <summary>
              {setup ? <img src={"/agents/" + setup.portrait} alt="" width="28" height="28" /> :
                <span className="studio-initial" aria-hidden="true">{[...agent.name][0]}</span>}
              <strong>{agent.name}</strong>
              <span className={freshHealth(agent.id) === "ready" ? "studio-online" : "studio-muted"}>
                {connectionLabel(agent.id)}
              </span>
            </summary>
            <div className="studio-account-body">
              <p>{setup?.instruction ?? <>Ollama가 설치된 PC에서 <code>{agent.model}</code> 모델을 실행기에 연결하세요.</>}</p>
              {setup && <a href={setup.url} target="_blank" rel="noreferrer">공식 가입·로그인 ↗</a>}
              {!linked ? <button type="button" disabled={busy} onClick={() => void act(async () => {
                setPair(await studioRequest("", { action: "pair", agent: agent.id })); setCopied(false);
              })}>연결 코드 발급</button> : <button type="button" disabled={busy} onClick={() => void act(async () => {
                await studioRequest("", { action: "revoke", agent: agent.id });
                if (pair?.agent === agent.id) setPair(undefined);
              })}>연결 해제</button>}
              {pair?.agent === agent.id && <aside className="studio-pair" aria-label={agent.name + " 연결 코드"}>
                <p>실행기 설정의 <code>AUTOSS_STUDIO_RUNNER_TOKEN</code>에 코드를 넣으세요.
                  {pair.driver === "ollama" && <> 실행기 모드는 <code>ollama</code>입니다.</>}</p>
                <code className="studio-token">{pair.token}</code>
                <button type="button" onClick={() => void navigator.clipboard?.writeText(pair.token).then(() => setCopied(true)).catch(() => setCopied(false))}>
                  {copied ? "복사됨" : "복사"}
                </button>
                <button type="button" onClick={() => setPair(undefined)}>닫기</button>
                <details className="studio-runner-help">
                  <summary>PC에서 실행 방법</summary>
                  <a href="/api/studio/download?file=runner-kit" download>Windows 백그라운드 실행기 ZIP 다운로드 ↗</a>
                  <p>압축을 풀고 해당 폴더의 PowerShell에서 아래 명령을 실행하세요. 입력 요청에 코드를 붙여넣으면 이 Windows 계정에 암호화해 보관하고, 로그인 후 자동으로 다시 시작합니다.</p>
                  <pre>{"powershell -NoProfile -ExecutionPolicy Bypass -File .\\Manage-StudioRunner.ps1 -Action Connect -StudioUrl '"+window.location.origin+"'"}</pre>
                  <p>다른 에이전트도 각자의 코드로 같은 명령을 실행하세요. 상태 확인과 연결 종료는 <a href="/studio/setup">처음 연결하기</a>에 있습니다.</p>
                  <details><summary>터미널에서 직접 실행하기</summary>
                  <a href="/api/studio/runner" download>실행기 다운로드</a>
                  <p>설치한 Node.js로 다운로드 폴더에서 실행하세요. 연결 코드는 입력 요청이 뜨면 붙여넣으세요.</p>
                  <pre>{[
                    "$env:AUTOSS_STUDIO_URL = '" + window.location.origin + "'",
                    ...(pair.driver === "ollama" ? ["$env:AUTOSS_STUDIO_RUNNER_DRIVER = 'ollama'"] : ["$env:AUTOSS_STUDIO_RUNNER_DRIVER = 'hub'"]),
                    "$env:AUTOSS_STUDIO_RUNNER_TOKEN = Read-Host 'Studio 연결 코드'",
                    "node ./studio-runner.mjs",
                  ].join("\n")}</pre>
                  </details>
                </details>
              </aside>}
            </div>
          </details>;
        })}
      </div>
      {snapshot && <details className="studio-add">
        <summary>내 에이전트 추가</summary>
        <form onSubmit={addAgent}>
          <label>에이전트 이름<input className="studio-text" required maxLength={40} value={newName} onChange={event => setNewName(event.target.value)} /></label>
          <label>PC에 설치한 Ollama 모델<input className="studio-text" required maxLength={100} value={newModel}
            onChange={event => setNewModel(event.target.value)} placeholder="예: gemma3:4b" /></label>
          <button type="submit" disabled={busy}>추가</button>
          <a href="https://ollama.com/download" target="_blank" rel="noreferrer">Ollama 설치 ↗</a>
        </form>
      </details>}
    </section>
    <div className="studio-columns">
      <form id="studio-team" className="studio-card studio-setup" onSubmit={start}>
        <header><h2>팀과 역할</h2><p>작업을 받을 수 있는 에이전트 두 명부터 시작할 수 있습니다.</p></header>
        <div className="studio-agents">
          {agents.filter(agent => connectionFor(agent.id) || roles[agent.id] !== undefined).map(({ id: agent, name }) => {
            return <div className="studio-agent" key={agent}>
              <div className="studio-agent-row">
                <label><input type="checkbox" checked={roles[agent] !== undefined}
                  disabled={roles[agent] === undefined && members.length >= studioTeamLimit}
                  onChange={event => toggleMember(agent, event.target.checked)} /> <strong>{name}</strong></label>
                {freshHealth(agent) !== "ready" && <span className="studio-muted">{connectionLabel(agent)}</span>}
              </div>
              {roles[agent] !== undefined && <input className="studio-text" aria-label={name + " 역할"} value={roles[agent] ?? ""} required maxLength={72}
                placeholder="예: 요구사항 검토" onChange={event => setRoles(current => ({ ...current, [agent]: event.target.value }))} />}
            </div>;
          })}
        </div>
        <header><h2>프로젝트 만들기</h2><p>선택한 에이전트에게 목표와 검토에 필요한 동료 결과가 전달됩니다.</p></header>
        <label>프로젝트 유형<select className="studio-text" value={kind} onChange={event => setKind(event.target.value === "general" ? "general" : "contest")}><option value="contest">공모전 · 대회 준비</option><option value="general">일반 프로젝트</option></select></label>
        {kind === "contest" && <>
          <label>공식 공고 주소<input className="studio-text" type="url" required maxLength={350} value={official} onChange={event => setOfficial(event.target.value)} placeholder="https://" /></label>
          <label>제출 마감 · 현재 기기의 시간대<input className="studio-text" type="datetime-local" required value={deadline} onChange={event => setDeadline(event.target.value)} /></label>
          <small className="studio-muted">마감이 다른 시간대로 공지됐다면 이 기기의 시간대로 환산해 입력해 주세요.</small>
        </>}
        <label>제목<input className="studio-text" required maxLength={80} value={title}
          onChange={event => setTitle(event.target.value)} placeholder="예: 공모전 제안서 초안과 검토" /></label>
        <label>목표와 완료 조건<textarea className="studio-text" required maxLength={kind === "contest" ? 300 : 850} value={goal}
          onChange={event => setGoal(event.target.value)} placeholder="필요한 결과, 제약 조건, 완료 기준을 적어 주세요." /></label>
        <button className="studio-primary" disabled={busy || !canStart} type="submit">목표 맡기기</button>
        {!canStart && <small className="studio-muted">작업 배정이 가능한 에이전트 두 명 이상을 선택하고 팀원의 역할을 입력하세요.</small>}
      </form>
      <section id="studio-runs" className="studio-card studio-runs">
        <header><h2>작업 기록</h2><p>담당 역할, 진행 단계, 동료 검토와 실제 회신을 확인하세요.</p></header>
        {!snapshot && !syncIssue && <p role="status">워크스페이스를 불러오는 중…</p>}
        {!!snapshot?.runs.length && <label className="studio-select">목표
          <select className="studio-text" value={run?.id} onChange={event => setSelected(event.target.value)}>
            {snapshot.runs.map(item => <option key={item.id} value={item.id}>{item.title} · {runStates[item.state]}</option>)}
          </select>
        </label>}
        {snapshot && !run && <p className="studio-empty">팀을 연결하고 목표를 맡기면 여기에 작업이 표시됩니다.</p>}
        {run && <>
          <div className="studio-run-title"><h3>{run.title}</h3><span role="status">{runStates[run.state]}</span></div>
          <p className="studio-muted">시작 <time dateTime={new Date(run.createdAt).toISOString()}>{clock.format(run.createdAt)}</time></p>
          {completedAt !== undefined && <p className="studio-muted">마지막 최종 회신 <time dateTime={new Date(completedAt).toISOString()}>{clock.format(completedAt)}</time></p>}
          <p className="studio-goal">{run.goal}</p>
          <dl className="studio-role-list">{run.members.map(member => <div key={member.agent}><dt>{labelFor(member.agent)}</dt><dd>{member.role}</dd></div>)}</dl>
          {run.state !== "done" && run.state !== "partial" && !(run.state === "blocked" && run.jobs.some(j => j.state === "blocked" && j.result)) &&
            <button type="button" disabled={busy} onClick={() => void act(async () => {
              await studioRequest("", { action: run.state === "running" ? "pause" : "resume", id: run.id });
            })}>{run.state === "running" ? "일시정지" : "이어가기"}</button>}
          {run.state === "blocked" && <p className="studio-notice">대기 시간이 지났거나 에이전트가 보류를 요청했습니다. 단계별 상태와 회신을 확인하세요.</p>}
          {run.state !== "running" && <div className="studio-run-delete">
            {deletingRun !== run.id ? <button type="button" disabled={busy} onClick={()=>setDeletingRun(run.id)}>이 목표의 기록 삭제</button> : <>
              <p>이 목표와 회신을 삭제합니다. 필요한 결과는 먼저 내려받으세요.</p>
              <button type="button" disabled={busy} onClick={()=>void act(async()=>{await studioRequest("",{action:"delete-run",id:run.id});setSelected("");setDeletingRun("");})}>삭제 확인</button>
              <button type="button" disabled={busy} onClick={()=>setDeletingRun("")}>취소</button>
            </>}
          </div>}
          {run.jobs.some(j => j.state === "timed-out") && <p className="studio-notice">기한 내에 도착한 회신으로 검토합니다. 미응답은 단계별 기록에 남습니다.</p>}
          {studioPhases.map(phase => <section className="studio-phase" key={phase} aria-label={phases[phase]}>
            <h4>{phases[phase]}</h4>
            {run.jobs.filter(job => job.phase === phase).map(job => <div key={job.id} className="studio-job">
              <div><strong>{labelFor(job.agent)}</strong>{job.peer && <span>{phase === "review" ? ` → ${labelFor(job.peer)} 검토` : ` · ${labelFor(job.peer)} 검토 반영`}</span>}
                <small>{jobStates[job.state]}</small></div>
              {job.result && <details><summary>{job.state === "blocked" ? "보류 회신 보기" : "회신 보기"}</summary>
                <p>{job.result.text}</p><time dateTime={job.result.receivedAt}>{clock.format(new Date(job.result.receivedAt))}</time>
              </details>}
            </div>)}
            {!run.jobs.some(job => job.phase === phase) && <p className="studio-muted">앞 단계 완료 후 시작</p>}
          </section>)}
        </>}
      </section>
    </div>
  </main>;
}

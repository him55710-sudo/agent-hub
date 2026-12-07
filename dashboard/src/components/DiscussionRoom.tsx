"use client";
import { AgentDiagram } from "./ProjectMap";
import { SaveResult } from "./ProjectShelf";

import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  discussionPlan,
  participants,
  portrait,
  roleNames,
} from "@/lib/discussion";
import type { ActiveRole } from "@/lib/operating-guide";
import {
  activeSteps,
  stageState,
  projectChoices,
  resultKind,
  type ProjectRun,
  type Step,
} from "@/lib/project-plan";
import type { TeamTask } from "@/lib/types";
import { TEAM_CHANNELS, teamMailRoute } from "@/lib/team-channels";
import { MarkdownBody } from "./HubDocument";
import { codexRoleLabel } from "@/lib/codex-roles";
const isNativeRole = (role: string) => role === "Cue" || role === "Pickle" || role === "Vooy";

const aliases: Record<string, ActiveRole> = {
  보이: "Vooy",
  부이: "Vooy",
  큐: "Cue",
  피클: "Pickle",
  인스팅트: "Instinct",
  닷: "Dot",
  포크: "Poke",
};
function addressed(value: string) {
  if (
    /(?:에이전트\s*)?(?:전원|모두|전체)\s*(?:참여|참가|토론|협의)|(?:모든|전체)\s*에이전트/.test(
      value,
    )
  )
    return participants;
  const matches = Array.from(
    value.matchAll(
      /@(vooy|cue|pickle|instinct|dot|poke|보이|부이|큐|피클|인스팅트|닷|포크)(?![a-z])/gi,
    ),
    (m) =>
      aliases[m[1]] ||
      participants.find((r) => r.toLowerCase() === m[1].toLowerCase())!,
  );
  return [...new Set(matches)];
}
const time = (at: string) =>
  new Intl.DateTimeFormat("ko-KR", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Seoul",
  }).format(new Date(at));
const modeName = (mode: ProjectRun["mode"]) =>
  mode === "codex"
    ? "로컬 Codex"
    : mode === "connected"
      ? "실제 서비스"
      : "팀 Gmail";
export function RoomComposer({
  fixedProject,
  folders = [],
  tasks,
  run,
  onSent,
  initialRole,
  pokeConfigured,
}: {
  pokeConfigured: boolean;
  tasks: TeamTask[];
  run?: ProjectRun;
  onSent: (id: string) => void;
  initialRole?: ActiveRole;
  fixedProject?: { id: string; title: string };
  folders?: { id: string; title: string }[];
}) {
  const choices = projectChoices(tasks, folders);
  function defaultRoles(id: string): ActiveRole[] {
    const team =
      choices.find((p) => p.id === id)?.stages.map((s) => s.role) || [];
    return team.length > 1
      ? [...new Set<ActiveRole>(["Cue", ...team])]
      : team.length
        ? team
        : ["Cue"];
  }
  const [roles, setRoles] = useState<ActiveRole[]>(() =>
    initialRole
      ? [initialRole]
      : run?.turns?.at(-1)?.roles ||
        defaultRoles(run?.project || fixedProject?.id || "hub"),
  );
  const [project, setProject] = useState(fixedProject?.id || "auto");
  const [route, setRoute] = useState<ProjectRun["mode"]>();
  const mode =
    run?.mode ||
    route ||
    "connected";
  const hasNativePoke = mode === "connected" && roles.includes("Poke");
  const coordinator = roles.length ? discussionPlan(roles)[0].role : undefined;
  const [brief, setBrief] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const lock = useRef(false);
  const attempt = useRef<{ id: string; signature: string } | undefined>(
    undefined,
  );
  const mentionKey = useRef("");
  const pendingKey =
    "autoss:pending-room:" +
    (run?.id || (fixedProject?.id || "") + "-" + (initialRole || "new"));
  function changeText(value: string) {
    setBrief(value);
    const found = addressed(value),
      key = found.join(",");
    if (found.length && key !== mentionKey.current) setRoles([...found]);
    mentionKey.current = key;
  }
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (lock.current || !roles.length || !brief.trim()) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const signature = JSON.stringify([
        run?.id,
        project,
        mode,
        brief.trim(),
        roles,
      ]);
      if (attempt.current?.signature !== signature) {
        let saved: { signature?: string; id?: string } | null = null;
        try {
          saved = JSON.parse(sessionStorage.getItem(pendingKey) || "null");
        } catch {}
        attempt.current = {
          signature,
          id:
            saved?.signature === signature && saved.id
              ? saved.id
              : crypto.randomUUID(),
        };
        try {
          sessionStorage.setItem(pendingKey, JSON.stringify(attempt.current));
        } catch {}
      }
      const id = attempt.current.id;
      const payload = run
        ? { action: "turn", id: run.id, turnId: id }
        : { action: "start", id, project, mode };
      const res = await fetch("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...payload, roles, brief: brief.trim() }),
      });
      const data = await res.json();
      if (!res.ok) throw Error(data.error || "요청 등록에 실패했습니다.");
      try {
        sessionStorage.removeItem(pendingKey);
      } catch {}
      setBrief("");
      mentionKey.current = "";
      attempt.current = undefined;
      onSent(run?.id || id);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <form className="room-compose" onSubmit={submit}>
      <div className="room-composer-title">
        <h2>{run ? "대화 이어가기" : "누구와 어떤 일을 할까요?"}</h2>
        <button
          type="button"
          className="all-roles"
          aria-pressed={roles.length === participants.length}
          onClick={() => setRoles([...participants])}
        >
          전원 토론
        </button>
      </div>
      <fieldset className="choose-roles">
        <legend className="sr-only">참가할 에이전트</legend>
        {participants.map((role) => (
          <button
            type="button"
            key={role}
            aria-pressed={roles.includes(role)}
            onClick={() =>
              setRoles((p) =>
                p.includes(role) ? p.filter((r) => r !== role) : [...p, role],
              )
            }
          >
            {mode === "codex" ? <span aria-hidden="true">✳</span> : <img src={portrait(role)} alt="" />}
            {mode === "codex" ? codexRoleLabel(role) : role}
            <span aria-hidden="true">{roles.includes(role) ? "✓" : "+"}</span>
          </button>
        ))}
      </fieldset>
      <textarea
        aria-label={run ? "후속 요청" : "팀 대화 요청"}
        required
        maxLength={2000}
        value={brief}
        onChange={(e) => changeText(e.target.value)}
        placeholder="예: @Dot @Pickle 이번 시안의 장단점을 토론해 줘"
      />
      <div className="room-actions">
        {run ? (
          <small>
            {run.title} · {modeName(run.mode)}
          </small>
        ) : (
          <>
            {fixedProject ? (
              <small>{fixedProject.title}</small>
            ) : (
              <select
                aria-label="대화 프로젝트"
                value={project}
                onChange={(e) => {
                  setProject(e.target.value);
                  setRoles(defaultRoles(e.target.value));
                }}
              >
                <option value="auto">내용으로 프로젝트 자동 분류</option>
                {choices.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title}
                  </option>
                ))}
              </select>
            )}
            <select
              aria-label="대화 실행 경로"
              value={mode}
              onChange={(e) => setRoute(e.target.value as ProjectRun["mode"])}
            >
              <option value="connected">실제 앱 / 연결된 서비스</option>
              <option value="mail">팀 Gmail</option>
              <option value="codex">Codex 내부 역할 · 외부 앱 호출 없음</option>
            </select>
          </>
        )}
        <button
          className="room-send"
          disabled={busy || !brief.trim() || roles.length === 0}
        >
          {busy
            ? "등록 중…"
            : roles.length > 1
              ? "토론 요청 ↑"
              : "요청 보내기 ↑"}
        </button>
      </div>
      <small className="room-delivery">
        {roles.length
          ? roles.length > 1
            ? (mode === "codex" ? codexRoleLabel(coordinator!) : "실제 " + coordinator) + "가 업무를 배정하고 " +
              roles.filter((r) => r !== coordinator).map(r => mode === "codex" ? codexRoleLabel(r) : r).join(" · ") +
              "의 회신을 모아 종합합니다."
            : (mode === "codex" ? codexRoleLabel(roles[0]) : "실제 " + roles[0]) + " 직접 호출"
          : "참가자를 선택하세요."}
        {roles.length > 0 &&
          " · " +
            (mode === "codex"
              ? "로컬 Codex로 실행"
              : mode === "connected"
                ? "실제 앱과 연결 채널로 전달"
                : "팀 메일로 전달")}
      </small>
      {roles.length > 1 && (
        <details className="turn-map">
          <summary>이번 요청의 구조도</summary>
          <AgentDiagram
            steps={discussionPlan(
              roles,
              choices.find((p) => p.id === (run?.project || project))?.stages,
              mode === "codex" ? "codex" : "service",
            )}
            mode={mode}
          />
        </details>
      )}
      {roles.length > 0 && mode !== "codex" && (
        <details className="recipient-info">
          <summary>실제 전송 채널</summary>
          {(roles.length > 1
            ? [...new Set<ActiveRole>(["Cue", ...roles])]
            : roles
          ).map((r) => (
            <div key={r}>
              {r} ·{" "}
              {mode === "connected" && isNativeRole(r)
                ? "실제 Android 앱 · 요청·답변 자동 인계"
                : r === "Poke" && hasNativePoke
                ? "V2 API 호출 · 새 요청은 Notion 결과 자동 수신 / Telegram"
                : mode === "connected" && (r === "Dot" || r === "Instinct") ? `${r === "Dot" ? "개인 Dot 웹" : "실제 WhatsApp"} · 브라우저 확장에 지정한 대화로 전달 · 연결 필요 시 보류`
                : r === "Dot" ? "팀 Gmail · 자체 발송은 Dot의 주기 점검 대기"
                : (teamMailRoute(r).handoff ? "Cue 경유 · " : "") +
                  teamMailRoute(r).recipient}
            </div>
          ))}
        </details>
      )}
      {error && (
        <p role="alert" className="hub-alert">
          {error}
        </p>
      )}
    </form>
  );
}

export function ProjectActivity({
  runs,
  compact = false,
}: {
  runs: ProjectRun[];
  compact?: boolean;
}) {
  const [project, setProject] = useState("");
  const [onlyOpen, setOnlyOpen] = useState(false);
  const selected = runs.filter(
    (r) =>
      (!project || r.project === project) &&
      (!onlyOpen || r.stages.some((s) => s.status !== "done")),
  );
  const list = compact ? selected.slice(0, 3) : selected;
  return (
    <section className="activity-panel">
      <div className="section-title">
        <h2>프로젝트별 대화와 활동</h2>
        {compact ? (
          <a href="#room">전체 보기 →</a>
        ) : (
          <div className="activity-filters">
            <select
              aria-label="활동 프로젝트"
              value={project}
              onChange={(e) => setProject(e.target.value)}
            >
              <option value="">모든 프로젝트</option>
              {Array.from(
                new Map(runs.map((r) => [r.project, r.title])),
                ([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ),
              )}
            </select>
            <button
              aria-pressed={onlyOpen}
              onClick={() => setOnlyOpen(!onlyOpen)}
            >
              미완료만
            </button>
          </div>
        )}
      </div>
      <div className="room-index">
        {list.map((run) => {
          const active = activeSteps(run),
            next = active[0],
            done = run.stages.filter((s) => s.status === "done").length;
          return (
            <a key={run.id} href={"#room/" + run.id}>
              <span className="thread-icon">
                <img
                  alt=""
                  src={portrait(next?.role || run.stages[0]?.role || "Cue")}
                />
              </span>
              <div>
                <small>
                  {run.title} · {modeName(run.mode)}
                </small>
                <b>{run.brief}</b>
                <small>
                  {active.length > 1
                    ? active
                        .map((s) => (run.mode === "codex" ? codexRoleLabel(s.role) : s.role) + " · " + stageState(s))
                        .join(" / ")
                    : next
                      ? (run.mode === "codex" ? codexRoleLabel(next.role) : next.role) + " · " + next.work
                      : "모든 단계 완료"}
                </small>
              </div>
              <span className="activity-pill">
                {run.paused
                  ? "일시정지"
                  : active.length > 1
                    ? "병렬 배정 " + active.length + "명"
                    : next
                      ? stageState(next)
                      : "완료"}
                <small>
                  {done}/{run.stages.length}
                </small>
              </span>
            </a>
          );
        })}
        {!list.length && (
          <p className="hub-empty">표시할 프로젝트 대화가 없습니다.</p>
        )}
      </div>
    </section>
  );
}

export function RunConversation({
  run,
  focus,
  tasks,
  onRefresh,
  pokeConfigured,
}: {
  pokeConfigured: boolean;
  run: ProjectRun;
  focus?: string;
  tasks: TeamTask[];
  onRefresh: () => void;
}) {
  const [issue, setIssue] = useState(""),
    [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<"talk" | "files">("talk");
  const [telegramReply, setTelegramReply] = useState("");
  const [nativeFeedback, setNativeFeedback] = useState<Record<string,string>>({});
  const active = activeSteps(run),
    current = active[0];
  const focusRef = useRef<HTMLLIElement | null>(null);
  useEffect(() => {
    focusRef.current?.scrollIntoView({ block: "center" });
  }, [focus, run.id, tab]);
  async function control(action: string, stepId?: string, answer?: string) {
    setBusy(true);
    setIssue("");
    try {
      const r = await fetch("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: run.id, action, stepId, answer }),
      });
      const result = await r.json();
      if (!r.ok) throw Error(result.error);
      setTelegramReply("");
      onRefresh();
    } catch (e) {
      setIssue((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const initial = run.turns?.find((t) => t.id === run.id);
  const turns = [
    ...(initial
      ? []
      : [{ id: run.id, brief: run.brief, at: run.at, roles: [] }]),
    ...(run.turns || []),
  ];
  const results = run.stages.filter((s) => s.status === "done" && s.result);
  function downloadLog() {
    const parts = ["# " + run.title, modeName(run.mode) + " · " + run.at];
    for (const turn of turns) {
      parts.push("## 내 요청 · " + turn.at, turn.brief);
      for (const s of run.stages.filter(
        (s) => s.turnId === turn.id || (!s.turnId && turn.id === run.id),
      )) {
        parts.push("### " + (run.mode === "codex" ? codexRoleLabel(s.role) : "실제 " + s.role) + " · " + stageState(s), s.work);
        if (s.started || s.finished)
          parts.push([s.started, s.finished].filter(Boolean).join(" → "));
        if (s.result) parts.push(s.result);
        for (const m of s.replies || [])
          parts.push("#### 메일 · " + m.from + " · " + m.at, m.body);
        if (s.threadId)
          parts.push("https://mail.google.com/mail/u/0/#all/" + s.threadId);
      }
    }
    for (const e of run.events || [])
      parts.push(e.at + " · " + (e.role || "") + " " + e.text);
    const url = URL.createObjectURL(
      new Blob([parts.join("\n\n")], { type: "text/markdown;charset=utf-8" }),
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = "autoss-" + run.id + ".md";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return (
    <section className="room-view">
      <a className="folder-back" href={"#folder/" + run.project}>
        ‹ {run.title} 대화방
      </a>
      <header className="room-head">
        <div>
          <small>
            {modeName(run.mode)} · {time(run.at)} 시작
          </small>
          <h2>{run.brief.split("\n")[0].slice(0, 96)}</h2>
        </div>
        {current && (
          <button
            disabled={busy}
            onClick={() => void control(run.paused ? "resume" : "pause")}
          >
            {run.paused ? "재개" : "일시정지"}
          </button>
        )}
      </header>
      {issue && (
        <p className="hub-alert" role="alert">
          {issue}
        </p>
      )}
      <div className="room-status" role="status">
        {run.paused
          ? "일시정지"
          : current
            ? active.map((s) => s.role + " · " + stageState(s)).join(" / ")
            : "모든 단계 완료"}
        {active.length === 1 && current?.detail && " · " + current.detail}
      </div>
      <a className="folder-back" href={"#folder/" + run.project + "/map"}>
        프로젝트 에이전트 구조도 ›
      </a>
      <div className="activity-filters room-switch">
        <button aria-pressed={tab === "talk"} onClick={() => setTab("talk")}>
          대화
        </button>
        <button aria-pressed={tab === "files"} onClick={() => setTab("files")}>
          작업 결과 {results.length}
        </button>
        <button onClick={downloadLog}>협의 기록 저장 ↓</button>
      </div>
      {tab === "files" && (
        <div className="output-grid">
          {results.map((s) => (
            <article className="output-card" key={s.id}>
              <small>
                {resultKind(run, s)} · {s.role} ·{" "}
                {s.finished && time(s.finished)}
              </small>
              <h2>{s.work}</h2>
              <MarkdownBody text={s.result!} />
              <SaveResult runId={run.id} stepId={s.id} />
              <button
                onClick={() => {
                  setTab("talk");
                  location.hash = "room/" + run.id + "/" + s.id;
                }}
              >
                이 결과의 협의 보기 →
              </button>
            </article>
          ))}
          {!results.length && (
            <p className="hub-empty">완료된 제작물이 아직 없습니다.</p>
          )}
        </div>
      )}
      {tab === "talk" &&
        turns.map((turn) => (
          <div key={turn.id} className="discussion-turn">
            <div className="owner-bubble">
              <small>내 요청 · {time(turn.at)}</small>
              <p>{turn.brief}</p>
            </div>
            <details className="turn-map">
              <summary>이 요청의 에이전트 구조도</summary>
              <AgentDiagram
                run={run}
                steps={run.stages.filter(
                  (s) => (s.turnId || run.id) === turn.id,
                )}
              />
            </details>
            <ol className="room-transcript">
              {run.stages
                .filter(
                  (s) =>
                    s.turnId === turn.id || (!s.turnId && turn.id === run.id),
                )
                .map((s) => (
                  <li
                    key={s.id}
                    ref={s.id === focus ? focusRef : undefined}
                    className={s.id === focus ? "selected-result" : ""}
                  >
                    {run.mode === "codex" ? <span className="internal-role-symbol" aria-hidden="true">✳</span> : <img src={portrait(s.role)} alt="" />}
                    <div className="speech">
                      <header>
                        <b>{run.mode === "codex" ? codexRoleLabel(s.role) : "실제 " + s.role}</b>
                        <small>
                          {s.phase ? resultKind(run, s) : roleNames[s.role]} ·{" "}
                          {stageState(s)}
                        </small>
                      </header>
                      {!s.result && <p>{s.work}</p>}
                      {s.started && (
                        <small>
                          {time(s.started)} 시작
                          {s.finished && " · " + time(s.finished) + " 완료"}
                        </small>
                      )}
                      {s.quota && (
                        <p role="alert" className="usage-warning">
                          사용량 제한 · {s.detail}
                        </p>
                      )}
                      {s.result && (
                        <div className="speech-result">
                          {s.result.length > 380 && s.id !== focus ? (
                            <details className="long-message">
                              <summary>
                                {s.result
                                  .split("\n")
                                  .find((x) => x.trim())
                                  ?.slice(0, 110)}{" "}
                                <small>전문 보기</small>
                              </summary>
                              <MarkdownBody text={s.result} />
                            </details>
                          ) : (
                            <MarkdownBody text={s.result} />
                          )}
                        </div>
                      )}
                      {s.nativeReply && <details><summary>실제 서비스에서 받은 회신·확인 요청</summary><MarkdownBody text={s.nativeReply}/></details>}
                      {(s.androidJobId || s.cueWebhookIncoming || s.browserReply || (s.role==="Poke"&&s.pokeReplyChannel==="notion"&&s.notionReply)) && s.status === "attention" && s.nativeReply && <details className="room-log"><summary>에이전트에게 설명하고 계속</summary><label>같은 프로젝트 단계에 보낼 답변<textarea maxLength={4000} value={nativeFeedback[s.id] || ""} onChange={event=>setNativeFeedback(values=>({...values,[s.id]:event.target.value}))}/></label><button disabled={busy || !nativeFeedback[s.id]?.trim()} onClick={()=>void control("clarify",s.id,nativeFeedback[s.id])}>실제 서비스에 답변 전달</button></details>}
                      {s.cueWebhookJobId&&<details className="room-log"><summary>실제 Cue 웹훅 전송·회신 근거</summary><p>요청 번호: {s.cueWebhookJobId}</p><p>{s.cueWebhookDelivery?.acceptedAt?`HTTP ${s.cueWebhookDelivery.responseStatus} 접수 확인 · ${time(s.cueWebhookDelivery.acceptedAt)}`:"접수 확인 전 · 실제 결과 메일과 별도로 확인합니다."}</p>{(s.cueWebhookReply||s.cueWebhookIncoming)&&<a href={`https://mail.google.com/mail/u/0/#all/${(s.cueWebhookReply||s.cueWebhookIncoming)!.threadId}`} target="_blank" rel="noreferrer">실제 Cue 결과 메일 원본 ↗</a>}</details>}
                      {active.includes(s) &&
                        run.mode === "connected" &&
                        s.role === "Poke" &&
                        s.status === "waiting" && (
                          <details className="room-log">
                            <summary>Telegram 답장 반영</summary>
                            <a
                              href={
                                TEAM_CHANNELS.find((c) => c.agent === "Poke")
                                  ?.url
                              }
                              target="_blank"
                              rel="noreferrer"
                            >
                              Poke 대화 열기 ↗
                            </a>
                            <label>
                              다음 담당자가 볼 Poke의 답장
                              <textarea
                                maxLength={4000}
                                value={telegramReply}
                                onChange={(e) =>
                                  setTelegramReply(e.target.value)
                                }
                              />
                            </label>
                            <button
                              disabled={busy || !telegramReply.trim()}
                              onClick={() =>
                                void control("accept", s.id, telegramReply)
                              }
                            >
                              답장을 기록하고 인계
                            </button>
                          </details>
                        )}
                      {s.replies?.length ? (
                        <details>
                          <summary>메일 원문 {s.replies.length}건</summary>
                          {s.replies.map((m) => (
                            <article key={m.id}>
                              <small>
                                {m.from} · {time(m.at)}
                              </small>
                              <p>{m.body}</p>
                              {active.includes(s) &&
                                s.status === "waiting" &&
                                s.threadId &&
                                (s.pokeDelivery ||
                                  m.id !== s.replies?.[0]?.id) && (
                                  <button
                                    disabled={busy}
                                    onClick={() =>
                                      void control(
                                        "accept",
                                        s.id,
                                        m.body.slice(0, 4000),
                                      )
                                    }
                                  >
                                    이 회신을 인계 결과로 채택
                                  </button>
                                )}
                            </article>
                          ))}
                        </details>
                      ) : null}
                      <div className="source-actions">
                        {s.threadId && (
                          <a href={"#mail/" + s.threadId}>원본 대화 ↗</a>
                        )}
                        {s.androidJobId && <a href={`#agent/${s.role}/channels`}>실제 앱 요청·답변 원문 ↗</a>}
                        {s.busSessionId && <a href={`#direct/${s.busSessionId}`}>실제 동료 요청·회신 원문 ↗</a>}
                        {s.browserReply && <a href={s.browserReply.url} target="_blank" rel="noreferrer">실제 웹 대화 원문 ↗</a>}
                        {s.messengerReply && <a href={`#agent/${s.role}/records`}>실제 {s.messengerReply.channel} 회신 원문 ↗</a>}
                        {s.notionReply && <a href={`https://www.notion.so/${s.notionReply.pageId.replaceAll("-","")}`} target="_blank" rel="noreferrer">실제 Notion 결과 원문 ↗</a>}
                        {run.mode === "codex" && s.started && (
                          <a href={"#chat/" + s.id}>Codex 대화 ↗</a>
                        )}
                        {s.previousAttempts?.map((id, i) => (
                          <a key={id} href={"#chat/" + id}>
                            이전 시도 {i + 1} ↗
                          </a>
                        ))}
                        {active.includes(s) && s.status === "attention" && (
                          <button
                            disabled={busy}
                            onClick={() => void control("retry", s.id)}
                          >
                            다시 시도
                          </button>
                        )}
                      </div>
                    </div>
                  </li>
                ))}
            </ol>
          </div>
        ))}
      {run.events?.length ? (
        <details className="room-log">
          <summary>작업 이력 {run.events.length}건</summary>
          {run.events.map((e, i) => (
            <p key={i}>
              <time>{time(e.at)}</time> {e.role} {e.text}
            </p>
          ))}
        </details>
      ) : null}
      <RoomComposer
        pokeConfigured={pokeConfigured}
        tasks={tasks}
        run={run}
        onSent={onRefresh}
      />
    </section>
  );
}

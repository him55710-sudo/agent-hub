"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  agendaNames,
  ballot,
  canResumeContestCouncil,
  councilResult,
  isBallot,
  isWorking,
  trackProjects,
  members,
  responseText,
  roundSteps,
  scopedNonResponses,
  sealed,
} from "@/lib/kirio";
import { portrait } from "@/lib/discussion";
import { continuitySteps } from "@/lib/continuity";
import { stageState, type ProjectRun, type Step } from "@/lib/project-plan";
import "./kirio.css";
import ActivityDesk, { ActualScreens } from "./ActivityDesk";

const tracks = {
  operations: "운영 검증",
  quant: "퀀트 연구",
  contest: "공모전·대회",
  sns: "SNS 성장",
};
const paths = {
  Cue: "Cue 앱",
  Pickle: "Pickle 앱",
  Vooy: "Vooy 앱",
  Dot: "개인 Dot 웹",
  Instinct: "WhatsApp",
  Poke: "Poke API",
};
const time = (at?: string) =>
  at
    ? new Date(at).toLocaleTimeString("ko-KR", {
        hour: "2-digit",
        minute: "2-digit",
      })
    : "";
type Notes = Record<string, { state: "saved" | "retry"; pageId?: string }>;
const isSix = (r: ProjectRun) =>
  r.mode === "connected" &&
  members.every((role) => r.stages.some((s) => s.role === role));
function noteFor(step: Step, notes: Notes) {
  return notes[step.androidJobId || step.id];
}
function elapsed(run: ProjectRun) {
  const finalAt = councilResult(run)?.vote.closed;
  const end = finalAt ?? run.stages.at(-1)?.finished;
  if (
    !end ||
    (!finalAt && (run.stages.some((s) => s.status !== "done") ||
      (run.council && run.council.state !== "complete")))
  )
    return "진행 중";
  return (
    Math.round((Date.parse(end) - Date.parse(run.at)) / 1000) + "초"
  );
}
export default function KirioRoom({
  runs,
  notes,
  ready,
  error,
  onRefresh,
  selectedId,
  photos,
}: {
  runs: ProjectRun[];
  notes: Notes;
  ready: boolean;
  error: string;
  onRefresh: () => Promise<void>;
  selectedId?: string;
  photos: Record<string, string>;
}) {
  const [tab, setTab] = useState("실제 화면"),
    [goal, setGoal] = useState(""),
    [track, setTrack] = useState("operations");
  const [mode, setMode] = useState("council"),
    [continuous, setContinuous] = useState(false),
    [code, setCode] = useState(false);
  const [issue, setIssue] = useState(""),
    [busy, setBusy] = useState(false),
    [evidence, setEvidence] = useState(""),
    [reopenId, setReopenId] = useState("");
  const [focus, setFocus] = useState(false);
  useEffect(() => {
    if (!focus) return;
    const exit = (e: KeyboardEvent) => {
      if (e.key === "Escape") setFocus(false);
    };
    window.addEventListener("keydown", exit);
    return () => window.removeEventListener("keydown", exit);
  }, [focus]);
  const submitLock = useRef(false),
    attempt = useRef<{ signature: string; id: string } | undefined>(undefined);
  const projects = runs.filter(isSix),
    run = projects.find((r) => r.id === selectedId) ?? projects[0],
    council = run?.council,
    round = council?.rounds.at(-1),
    result = run && councilResult(run);
  const go = (id: string) => {
    location.hash = "kirio/" + id;
  };
  async function post(body: Record<string, unknown>) {
    if (submitLock.current) return;
    submitLock.current = true;
    setBusy(true);
    setIssue("");
    try {
      const res = await fetch("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) throw Error(data.error || "실행 요청을 확인하세요.");
      await onRefresh();
      if (data.run) {
        go(data.run.id);
        setGoal("");
        attempt.current = undefined;
      }
      return true;
    } catch (e) {
      setIssue((e as Error).message);
      return false;
    } finally {
      setBusy(false);
      submitLock.current = false;
    }
  }
  function start(e: FormEvent) {
    e.preventDefault();
    if (!goal.trim()) return;
    const params = {
      action: mode,
      project: trackProjects[track as keyof typeof trackProjects],
      brief: goal.trim(),
      track,
      continuous,
      allowCode: code,
      mode: "connected",
      roles: members,
    };
    const signature = JSON.stringify(params);
    if (attempt.current?.signature !== signature)
      attempt.current = { signature, id: crypto.randomUUID() };
    void post({ ...params, id: attempt.current.id });
  }
  const roleDecision = council?.rounds.findLast(
    (r) => r.agenda === "roleVote" && r.locked,
  );
  const roleRound =
    roleDecision &&
    council?.rounds
      .slice(0, council.rounds.indexOf(roleDecision))
      .findLast((r) => r.agenda === "roles" && r.closed);
  const currentSteps = run ? (round ? roundSteps(run, round) : run.stages) : [];
  return (
    <section className={"kirio" + (focus ? " kirio-focus" : "")}>
      <nav aria-label="Kirio 화면">
        {["팀 작업실", "실제 화면", "활동·발송", "회의실", "성과"].map((label) => (
          <button
            key={label}
            aria-pressed={tab === label}
            onClick={() => {
              setTab(label);
              if (label !== "팀 작업실") setFocus(false);
            }}
          >
            {label}
          </button>
        ))}
        {tab === "팀 작업실" && (
          <button
            className="kirio-focus-button"
            aria-pressed={focus}
            onClick={() => setFocus(!focus)}
          >
            {focus ? "기본 보기" : "6분할 크게 보기"}
          </button>
        )}
      </nav>
      {error && <p role="alert">{error}</p>}
      {issue && <p role="alert">{issue}</p>}
      {tab === "활동·발송" && <ActivityDesk photos={photos} onRefresh={onRefresh}/>}
      {tab === "실제 화면" && <ActualScreens photos={photos}/>}
      {tab === "팀 작업실" && !focus && (
        <details className="kirio-compose" open={!run}>
          <summary>새 프로젝트 시작</summary>
          <form onSubmit={start}>
            <label htmlFor="kirio-goal">공동 목표</label>
            <textarea
              id="kirio-goal"
              maxLength={2000}
              rows={2}
              value={goal}
              onChange={(e) => setGoal(e.target.value)}
              placeholder="여섯 서비스가 함께 만들 결과와 완료 조건"
            />
            <div className="kirio-tools">
              <select
                aria-label="목표 분야"
                value={track}
                onChange={(e) => setTrack(e.target.value)}
              >
                {Object.entries(tracks).map(([key, v]) => (
                  <option key={key} value={key}>
                    {v}
                  </option>
                ))}
              </select>
              <select
                aria-label="운영 방식"
                value={mode}
                onChange={(e) => setMode(e.target.value)}
              >
                <option value="council">Kirio 공동 결정</option>
                <option value="start">연구 비교 · Cue 배정</option>
              </select>
              {mode === "council" && (
                <>
                  <label>
                    <input
                      type="checkbox"
                      checked={continuous}
                      onChange={(e) => setContinuous(e.target.checked)}
                    />{" "}
                    다음 목표 이어가기
                  </label>
                  <label>
                    <input
                      type="checkbox"
                      checked={code}
                      onChange={(e) => setCode(e.target.checked)}
                    />{" "}
                    로컬 Codex 개발
                  </label>
                </>
              )}
              <button className="kirio-primary" disabled={busy || !goal.trim()}>
                프로젝트 시작
              </button>
            </div>
          </form>
        </details>
      )}
      <div className="kirio-tools kirio-switch">
        {projects.length > 0 && (
          <label>
            프로젝트{" "}
            <select value={run?.id} onChange={(e) => go(e.target.value)}>
              {projects.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.council ? "Kirio" : "Cue 비교"} · {r.brief.slice(0, 42)}
                </option>
              ))}
            </select>
          </label>
        )}
        {run && (
          <button
            disabled={busy}
            onClick={() =>
              void post({ action: run.paused || run.suspension ? "resume" : "pause", id: run.id })
            }
          >
            {run.suspension ? "저장한 작업으로 복귀" : run.paused ? "재개" : "일시정지"}
          </button>
        )}
      </div>
      {run && (
        <header>
          <small>
            {council ? tracks[council.track] : "Cue 배정 비교 실행"} ·{" "}
            {run.paused
              ? "일시정지"
              : round
                ? agendaNames[round.agenda]
                : elapsed(run)}
          </small>
          <h2>
            {(council?.objective || run.brief)
              .split(/[。\n]|(?<=다[.])\s/)[0]
              .slice(0, 105)}
          </h2>
          <details>
            <summary>전체 목표와 제약</summary>
            <p>{run.brief}</p>
          </details>
          {council?.reason && <p role="status">{council.reason}</p>}
          {council?.sharedEvidenceAfter && (
            <p>{round?.scopedFinal ? "공동 증거 · Cue와 Pickle의 전체 회신을 Notion 원본과 대조했습니다." : "공동 증거 · 투표 전 Hub가 여섯 회신을 Notion 원본과 대조합니다."}</p>
          )}
          {round?.evidenceCheck && <details><summary>Notion 대조 진행 중</summary><pre>{round.evidenceCheck}</pre></details>}
        </header>
      )}
      {tab === "팀 작업실" && (
        <div className="kirio-grid">
          {members.map((role) => {
            const serviceSteps = currentSteps.filter((s) => s.role === role);
            const s =
              serviceSteps.find((s) =>
                ["working", "waiting", "attention"].includes(s.status),
              ) ??
              serviceSteps.filter((s) => s.status === "done").at(-1) ??
              serviceSteps[0];
            const duty =
              run &&
              roleRound &&
              roundSteps(run, roleRound).find((step) => step.role === role);
            const note = s && noteFor(s, notes),
              hidden = !!(s && run && sealed(run, s));
            return (
              <article className="kirio-terminal" key={role}>
                <header>
                  <img src={portrait(role)} alt="" />
                  <div>
                    <strong>{role}</strong>
                    <small>
                      {s?.transport === "cue-webhook"
                        ? "Cue 웹훅"
                        : paths[role]}
                    </small>
                  </div>
                  <span>
                    {s ? stageState(s) : ready ? "대기" : "불러오는 중"}
                  </span>
                </header>
                {duty && (
                  <details>
                    <summary>합의한 역할</summary>
                    <p>{responseText(duty)}</p>
                  </details>
                )}
                <pre>
                  {hidden && s?.status === "done"
                    ? "회신 봉인 · 회차 종료 후 공개"
                    : s?.result ||
                      s?.nativeReply ||
                      s?.detail ||
                      (s
                        ? "이번 요청의 전송을 기다립니다."
                        : "참여 중인 프로젝트가 없습니다.")}
                </pre>
                <footer>
                  <small>
                    {note?.state === "saved"
                      ? "Notion 기록됨"
                      : note?.state === "retry"
                        ? "Notion 재시도"
                        : time(s?.finished || s?.started)}
                  </small>
                  <a href={"#desk/" + role}>1:1 대화 ↗</a>
                  {role === "Cue" && (
                    <a
                      href="https://t.me/manus_ai_agent_bot"
                      target="_blank"
                      rel="noreferrer"
                    >
                      Telegram ↗
                    </a>
                  )}
                </footer>
                {s?.status === "attention" && (
                  <details>
                    <summary>회신 확인·복구</summary>
                    <a href={"#room/" + run!.id + "/" + s.id}>
                      연결 상태와 회신 원문 열기
                    </a>
                  </details>
                )}
              </article>
            );
          })}
        </div>
      )}
      {tab === "회의실" && (
        <>
          {!round && (
            <p>
              {run
                ? "이 실행은 Cue 배정 방식입니다."
                : "공동 목표를 입력하면 첫 회의가 열립니다."}
            </p>
          )}
          {run &&
            council &&
            [...council.rounds].reverse().map((r) => (
              <details
                className="kirio-minutes"
                open={r.id === round?.id}
                key={r.id}
              >
                <summary>
                  {isWorking(r.agenda) ? "작업" : "회의"} ·{" "}
                  {agendaNames[r.agenda]}{" "}
                  <small>
                    {r.locked ? "결정 잠금" : r.outcome || "진행 중"}
                  </small>
                </summary>
                <p>
                  {r.outcome ||
                    "응답 " +
                      roundSteps(run, r).filter((s) => s.status === "done")
                        .length +
                      "/6"}{" "}
                  · {time(r.opened)}
                </p>
                {r.scopedFinal && <p>내부 초안 · {scopedNonResponses(run,r).join(" · ")}</p>}
                {r.material && (
                  <details>
                    <summary>안건 자료</summary>
                    <pre>{r.material}</pre>
                  </details>
                )}
                {continuitySteps(run, r).map((step) => {
                  const note = noteFor(step, notes);
                  return <details key={step.id}>
                    <summary>{step.continuity?.reviewOf ? "보완 산출물 검토" : "보완 작업"} · {step.role} · {stageState(step)}</summary>
                    <p>{step.continuity!.missing.join(", ")} · {step.continuity!.cause}</p>
                    {step.result || step.detail ? <pre>{responseText(step) || step.detail}</pre> : null}
                    {note?.state === "saved" && note.pageId && <p><a
                      href={"https://www.notion.so/" + note.pageId.replaceAll("-", "")} target="_blank" rel="noreferrer">Notion에 기록된 실제 회신 ↗</a></p>}
                  </details>;
                })}
                {roundSteps(run, r).map((s) => {
                  const privateReply = sealed(run, s);
                  const vote = isBallot(r.agenda) && ballot(s.result);
                  const note = noteFor(s, notes);
                  return (
                    <details key={s.id}>
                      <summary>
                        {s.role} ·{" "}
                        {privateReply ? "개표 전" : vote || stageState(s)}
                      </summary>
                      <pre>
                        {privateReply
                          ? "회차 종료 후 공개"
                          : responseText(s) || s.detail || "회신 대기"}
                      </pre>
                      {!privateReply && s.status === "done" && note?.state === "saved" && note.pageId && (
                        <p>
                          <a href={"https://www.notion.so/" + note.pageId.replaceAll("-", "")} target="_blank" rel="noreferrer">Notion에 기록된 실제 회신 ↗</a>
                        </p>
                      )}
                      {!privateReply && s.notionReviewDraft && s.notionReviewDraft.jobId === s.androidJobId && (
                        <p>
                          같은 요청 번호의 보조 검토 기록 · {time(s.notionReviewDraft.checkedAt)} ·{" "}
                          <a href={"https://www.notion.so/" + s.notionReviewDraft.pageId.replaceAll("-", "")} target="_blank" rel="noreferrer">Notion 원문</a>
                        </p>
                      )}
                    </details>
                  );
                })}
              </details>
            ))}
          {run && canResumeContestCouncil(run) ? (
            <button
              disabled={busy}
              onClick={() => void post({ action: "resume-council", id: run.id })}
            >
              여섯 서비스의 역할 투표로 내부 초안 재개
            </button>
          ) : run && council?.state === "hold" && !round?.closed && (
            <button
              disabled={busy}
              onClick={() => void post({ action: "extend", id: run.id })}
            >
              같은 요청으로 회차 연장
            </button>
          )}
          {run &&
            round?.closed &&
            ["hold", "complete"].includes(council!.state) && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void post({
                    action: "evidence",
                    id: run.id,
                    stepId: council!.rounds.some((r) => r.id === reopenId)
                      ? reopenId
                      : undefined,
                    answer: evidence,
                  });
                }}
              >
                <label>
                  재검토할 결정
                  <select
                    value={
                      council!.rounds.some((r) => r.id === reopenId)
                        ? reopenId
                        : ""
                    }
                    onChange={(e) => setReopenId(e.target.value)}
                  >
                    <option value="">마지막 회차</option>
                    {council!.rounds
                      .filter((r) => r.locked && r.id !== round.id)
                      .map((r) => (
                        <option key={r.id} value={r.id}>
                          {agendaNames[r.agenda]} · {time(r.opened)}
                        </option>
                      ))}
                  </select>
                </label>
                <label>
                  재검증할 새 근거
                  <textarea
                    value={evidence}
                    onChange={(e) => setEvidence(e.target.value)}
                  />
                </label>
                <button disabled={busy || !evidence.trim()}>
                  근거 검증 회의 열기
                </button>
              </form>
            )}
        </>
      )}
      {tab === "성과" && (
        <>
          {result && <section><h2>최종 산출물</h2>
              {result.contributions.map(entry => <details className="kirio-minutes" key={entry.id}>
                <summary>{entry.role} · {entry.item?.split("\n",1)[0] || "기여 원문"}</summary><pre>{entry.body}</pre>
              </details>)}
              <h3>최종 검증 · {result.vote.outcome}</h3>
              {council?.archiveProof && <p>Notion 원본 대조 · 실제 회신 {council.archiveProof.matched}/{council.archiveProof.receipts} · 회의록 {council.archiveProof.minutes}/{council.archiveProof.rounds} · 최종본 {council.archiveProof.resultMatched ? "일치" : "확인 중"}{council.archiveProof.legacyUnanswered ? ` · 이전 제작 경로 미수신 ${council.archiveProof.legacyUnanswered}건` : ""}</p>}
              {result.votes.map(entry => <details key={entry.id}><summary>{entry.role} · {entry.choice}</summary><pre>{entry.body}</pre></details>)}
            </section>}
          <h2>실행 비교</h2>
          <div className="kirio-scroll">
            <table>
              <thead>
                <tr>
                  <th>프로젝트</th>
                  <th>방식</th>
                  <th>실제 회신</th>
                  <th>기록</th>
                  <th>소요 시간</th>
                </tr>
              </thead>
              <tbody>
                {projects.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <button
                        onClick={() => {
                          go(r.id);
                          setTab("팀 작업실");
                        }}
                      >
                        {r.brief.slice(0, 42)}
                      </button>
                    </td>
                    <td>{r.council ? "공동 결정" : "Cue 배정"}</td>
                    <td>
                      {
                        r.stages.filter(
                          (s) =>
                            s.status === "done" &&
                            !s.result?.startsWith("오너가 확인한"),
                        ).length
                      }
                      /{r.stages.length}
                    </td>
                    <td>
                      {
                        r.stages.filter(
                          (s) => noteFor(s, notes)?.state === "saved",
                        ).length
                      }
                    </td>
                    <td>{elapsed(r)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {run && (
            <details className="kirio-minutes" open>
              <summary>서비스별 기여</summary>
              {members.map((role) => (
                <p key={role}>
                  {role} · 회신{" "}
                  {
                    run.stages.filter(
                      (s) =>
                        s.role === role &&
                        s.status === "done" &&
                        !s.result?.startsWith("오너가 확인한"),
                    ).length
                  }{" "}
                  · 산출물{" "}
                  {
                    run.stages.filter(
                      (s) =>
                        s.role === role && /^ARTIFACT:/im.test(s.result || ""),
                    ).length
                  }
                </p>
              ))}
            </details>
          )}
          {run && council?.code && (
            <section>
              <h3>Codex 개발 · {council.code.state}</h3>
              <p>{council.code.result}</p>
              {council.code.files?.map((file) => (
                <p key={file}>
                  <a
                    href={
                      "/api/kirio-artifacts?" +
                      new URLSearchParams({ run: run.id, file })
                    }
                    download
                  >
                    {file} 다운로드
                  </a>
                </p>
              ))}
              {council.code.state === "attention" && (
                <button
                  disabled={busy}
                  onClick={() =>
                    void post({ action: "retry-code", id: run.id })
                  }
                >
                  같은 계획으로 개발 재시도
                </button>
              )}
            </section>
          )}
        </>
      )}
    </section>
  );
}

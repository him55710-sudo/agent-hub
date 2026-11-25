"use client";
import { useCallback, useEffect, useState } from "react";
import {
  mobileShareAddress,
  asRole,
  type AgentQuestion,
  type QuestionFeed,
} from "@/lib/agent-questions";
import { participants, portrait } from "@/lib/discussion";
import { TEAM_GMAIL } from "@/lib/team-channels";
import type { Folder } from "@/lib/project-library";
import ScreenQuestion from "./ScreenQuestion";

export function useQuestions() {
  const [feed, setFeed] = useState<QuestionFeed>(),
    [issue, setIssue] = useState("");
  const refresh = useCallback(async () => {
    try {
      const r = await fetch("/api/agent-questions", { cache: "no-store" });
      if (!r.ok) throw Error();
      setFeed(await r.json());
      setIssue("");
    } catch {
      setIssue("확인 요청을 갱신하지 못했습니다.");
    }
  }, []);
  useEffect(() => {
    let busy = false,
      alive = true;
    async function poll() {
      if (!alive || busy || document.hidden) return;
      busy = true;
      try {
        await refresh();
      } finally {
        busy = false;
      }
    }
    void poll();
    const timer = setInterval(poll, 5000);
    document.addEventListener("visibilitychange", poll);
    return () => {
      alive = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", poll);
    };
  }, [refresh]);
  return { feed, issue, refresh };
}
const stamp = (at?: string) =>
  at && !Number.isNaN(Date.parse(at))
    ? new Date(at).toLocaleString("ko-KR", {
        timeZone: "Asia/Seoul",
        month: "numeric",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "수신 전";
export function unread(items: AgentQuestion[] = []) {
  return items.filter((q) => !q.closed && !q.read).length;
}
export default function QuestionInbox({
  state,
  folders,
  role,
  project,
  runId,
}: {
  state: ReturnType<typeof useQuestions>;
  folders: Folder[];
  role?: string;
  project?: string;
  runId?: string;
}) {
  const [filter, setFilter] = useState("all"),
    [person, setPerson] = useState(""),
    [search, setSearch] = useState(""),
    [busy, setBusy] = useState(""),
    [error, setError] = useState("");
  const scoped = (state.feed?.items || []).filter(
    (q) =>
      (!role || q.role === role) &&
      (!project || q.project === project) &&
      (!runId || q.runId === runId),
  );
  const term = search.trim().toLocaleLowerCase();
  const filtered = !!term || !!person || filter !== "all";
  const byProject = new Map(folders.map(f => [f.id, f.title]));
  const items = scoped.filter(
    (q) =>
      (!person || q.role === person) &&
      (!term || [q.question, q.role, q.topic, q.source, byProject.get(q.project || "") || "프로젝트 미지정"]
        .some(value => value.toLocaleLowerCase().includes(term))) &&
      (filter === "all" ||
        (filter === "unread" ? !q.read && !q.closed : q.closed)),
  );
  function resetFilters() {
    setSearch(""); setFilter("all"); setPerson("");
  }
  async function toggle(q: AgentQuestion) {
    setBusy(q.id);
    setError("");
    try {
      const r = await fetch("/api/agent-questions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: q.id, read: !q.read }),
      });
      if (!r.ok) throw Error();
      await state.refresh();
    } catch {
      setError("읽음 상태를 저장하지 못했습니다.");
    } finally {
      setBusy("");
    }
  }
  return (
    <section className="question-panel" aria-label="에이전트 확인 요청">
      <header className="library-heading">
        <h2>
          {role ? role + "의 확인 요청" : "에이전트 확인 요청"}{" "}
          {state.feed && <small>안 읽음 {unread(scoped)} · 전체 {scoped.length}</small>}
        </h2>
      </header>
      {state.feed?.android && !project && !runId && (!role || role === "Cue" || role === "Vooy" || role === "Pickle") && (
        <details className="android-sync"><summary>BlueStacks 자동 수신 · {state.feed.android.enabled ? state.feed.android.detail : "꺼짐"}</summary>
          <p>열려 있는 Cue·Pickle·Vooy 대화 화면에서 보이는 문구를 약 15초 간격으로 읽습니다. 대화는 원본·연동에 보관하고, 앱에서 발신자를 확인한 질문은 이 수신함에 보관합니다.</p>
          <p>보관한 화면 {state.feed.android.records}개 · 최근 대화 확인 {stamp(state.feed.android.lastSeen)}</p>
          <button type="button" disabled={!!busy} className="filter-reset" onClick={async () => {
            setBusy("android"); setError("");
            try {
              const r = await fetch("/api/agent-questions", {method:"POST", headers:{"Content-Type":"application/json"},
                body:JSON.stringify({action:"android-sync", enabled: !state.feed?.android?.enabled})});
              if (!r.ok) throw Error();
              await state.refresh();
            } catch { setError("자동 수신 설정을 저장하지 못했습니다."); } finally { setBusy(""); }
          }}>{state.feed.android.enabled ? "자동 수신 일시정지" : "자동 수신 시작"}</button>
        </details>
      )}
      {!runId && <ScreenQuestion role={role} project={project} folders={folders} onSaved={async () => {
        resetFilters(); await state.refresh();
      }} />}
      <div className="question-filters">
        <input type="search" placeholder="질문 내용·프로젝트 검색" aria-label="질문 검색" value={search} onChange={e => setSearch(e.target.value)} />
        <label className="sr-only" htmlFor="ask-status">
          질문 표시 범위
        </label>
        <select
          id="ask-status"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        >
          <option value="all">모든 질문</option>
          <option value="unread">안 읽은 질문</option>
          <option value="closed">원본 처리 기록 있음</option>
        </select>
        {!role && (
          <select
            aria-label="질문한 에이전트"
            value={person}
            onChange={(e) => setPerson(e.target.value)}
          >
            <option value="">모든 에이전트</option>
            {participants.map((p) => (
              <option key={p}>{p}</option>
            ))}
          </select>
        )}
        {filtered && <button type="button" className="filter-reset" onClick={resetFilters}>필터 초기화</button>}
      </div>
      {filtered && state.feed && <small role="status">검색 결과 {items.length}건</small>}
      {(state.issue || error) && <p role="alert">{error || state.issue}</p>}
      {items.map((q) => (
        <article key={q.id} className="question-card">
          <img alt="" src={portrait(q.role)} />
          <div>
            <header>
              <b>{q.role}</b>
              <span>
                {q.source}
                {q.via ? " · " + q.via : ""}
              </span>
              <time>{stamp(q.at)}</time>
            </header>
            <p className="question-body">{q.question}</p>
            <small>
              {q.project && byProject.has(q.project) ? <a href={"#folder/" + q.project + "/questions"}>{byProject.get(q.project)}</a> : "프로젝트 미지정"}{" "}
              · {q.topic}
            </small>
            <footer>
              <span>
                {q.closed ? "원본 처리 기록 있음" : q.read ? "읽음" : "안 읽음"}
              </span>
              {q.url && <a
                href={q.url}
                target={q.url.startsWith("https://") ? "_blank" : undefined}
                rel="noreferrer"
              >
                원문 보기 ›
              </a>}
              {q.runId && (
                <a href={"#room/" + q.runId + "/" + q.stepId}>작업 대화 ›</a>
              )}
              <button
                type="button"
                disabled={!!busy}
                onClick={() => void toggle(q)}
              >
                {q.read ? "안 읽음으로 표시" : "읽음 표시"}
              </button>
            </footer>
          </div>
        </article>
      ))}
      {!items.length && (
        <p className="library-empty">
          {state.issue && !state.feed ? "수신함에 연결할 수 없습니다." : !state.feed
            ? "질문 기록을 불러오는 중…" : filtered
            ? "이 조건에 맞는 질문이 없습니다. 필터를 초기화하면 전체 질문을 볼 수 있습니다."
            : "아직 도착한 확인 요청이 없습니다."}
        </p>
      )}
      <details className="question-connections"><summary>연동 상태와 메일 공유 방법</summary>
      {state.feed?.mobile
        .filter((c) => !role || c.role === role)
        .map((c) => (
          <details key={c.role} className="question-sync">
            <summary>
              {c.role} 모바일 보고 ·{" "}
              {c.replyAt ? "설정 요청 회신 도착" : "설정 요청 회신 대기"}
            </summary>
            <p>
              {stamp(c.requestedAt)}에{" "}
              {c.role === "Vooy" ? "Cue를 통해 Vooy에" : "Cue에"} 모바일 확인
              질문 전달을 요청했습니다.{" "}
              <a className="question-link" href={"#mail/" + c.threadId}>
                연동 요청 원문 ›
              </a>
            </p>
            {c.recipeId && /^[a-f0-9-]{36}$/.test(c.recipeId) && (
              <p>
                최근 레시피 점검 · {stamp(c.testedAt)} · {c.testDetail}{" "}
                <a
                  className="question-link"
                  href={"https://app.vooy.com/ko/recipes/" + c.recipeId}
                  target="_blank"
                  rel="noreferrer"
                >
                  Vooy 레시피 열기 ›
                </a>
              </p>
            )}
          </details>
        ))}
      <details className="question-sync">
        <summary>아이폰에서 질문 직접 공유</summary>
        <p>
          앱에서 질문 문구를 복사하거나 공유한 뒤 {TEAM_GMAIL} 계정으로 아래
          주소에 보내세요. 제목은 자유롭게 적을 수 있습니다. 허브에는 직접
          공유한 원문으로 표시됩니다.
        </p>
        <ul>
          {(role && asRole(role) ? [asRole(role)!] : participants).map((r) => (
            <li key={r}>
              <a
                href={
                  "mailto:" +
                  mobileShareAddress(r) +
                  "?subject=" +
                  encodeURIComponent(
                    (project ? "[autoss-project:" + project + "] " : "") +
                      r +
                      " 확인 요청",
                  )
                }
              >
                {r} · {mobileShareAddress(r)}
              </a>
            </li>
          ))}
        </ul>
        <a
          className="question-link"
          download
          href="/autoss-mobile-contacts.vcf"
        >
          Cue·Vooy 공유 연락처 저장
        </a>
      </details>
      <details className="question-sync">
        <summary>수신 경로와 최근 동기화</summary>
        <p>
          휴대폰에서 에이전트가 팀 Gmail 또는 Notion에 전달한 질문과 로컬
          Codex의 질문을 표시합니다. 앱 전용 확인창의 직접 동기화는 확인되지
          않았습니다. 실제 발송 결정은 원래 대화에서 진행하세요.
        </p>
        <ul>
          <li>
            팀 Gmail 원문 · {stamp(state.feed?.mailAt)}
            {state.feed?.remaining
              ? " · 원문 " + state.feed.remaining + "개 조회 대기"
              : ""}
          </li>
          <li>팀 Notion 라운드테이블 · {stamp(state.feed?.notionAt)}</li>
          <li>
            Vooy 기록 페이지 ·{" "}
            {state.feed?.pageBound ? stamp(state.feed.pageAt) : "연결 전"}
          </li>
        </ul>
        {state.feed?.mailIssue && <p>{state.feed.mailIssue}</p>}
        {state.feed?.pageIssue && <p>{state.feed.pageIssue}</p>}
      </details>
      </details>
    </section>
  );
}

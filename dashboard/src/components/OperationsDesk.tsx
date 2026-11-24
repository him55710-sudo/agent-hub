"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { AgentDiagram } from "./ProjectMap";
import { discussionPlan } from "@/lib/discussion";
import {
  activeSteps,
  projectChoices,
  type ProjectRun,
} from "@/lib/project-plan";
import type { TeamFeed } from "@/lib/types";
import { teamMailRoute } from "@/lib/team-channels";

type Social = {
  configured: boolean;
  feed?: {
    username: string;
    at: string;
    posts: { id: string; caption?: string; permalink?: string }[];
  } | null;
};
const stepLabels = {
  pending: "다음 차례",
  working: "작업 중",
  waiting: "회신 대기",
  done: "완료",
  attention: "확인 필요",
};
async function request(path: string, data?: object) {
  const r = await fetch(
    path,
    data
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(data),
        }
      : { cache: "no-store" },
  );
  const v = await r.json();
  if (!r.ok) throw new Error(v.error || "연결을 확인하세요.");
  return v;
}
function Instagram({ onBrief }: { onBrief: (v: string) => void }) {
  const [state, setState] = useState<Social>(),
    [account, setAccount] = useState(""),
    [token, setToken] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    request("/api/instagram")
      .then(setState)
      .catch((e) => setError(e.message));
  }, []);
  async function sync(connect: boolean) {
    setBusy(true);
    setError("");
    try {
      setState(
        await request(
          "/api/instagram",
          connect
            ? { action: "connect", account, token }
            : { action: "refresh" },
        ),
      );
      setToken("");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="ops-card">
      <summary>
        Instagram ·{" "}
        {state?.feed
          ? "@" + state.feed.username
          : state?.configured
            ? "인증 확인 필요"
            : "계정 연결 전"}
      </summary>
      <p>
        공모전은 게시물 링크와 보이는 본문을 함께 넣어 근거를 대조하세요. 로컬
        Codex는 제공한 자료로 작업합니다. 내 비즈니스·크리에이터 계정의 최근
        게시물은 Meta가 승인한 읽기 권한으로 가져옵니다.
      </p>
      <div className="ops-links">
        <a href="/#doc/421f4aa14014810c99e0ee5be8c489ee">
          BDAI 공모전 조사 기록
        </a>
        <a
          href="https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login/get-started/"
          target="_blank"
          rel="noreferrer"
        >
          Meta 연결 안내 ↗
        </a>
      </div>
      {state?.feed && (
        <>
          <p>마지막 조회 {new Date(state.feed.at).toLocaleString("ko-KR")}</p>
          {state.feed.posts.map((p) => (
            <div key={p.id} className="ops-post">
              <a href={p.permalink} target="_blank" rel="noreferrer">
                {p.caption?.slice(0, 100) || "Instagram 게시물"} ↗
              </a>
              <button
                onClick={() =>
                  onBrief(
                    [p.permalink, p.caption]
                      .filter(Boolean)
                      .join("\n")
                      .slice(0, 1800),
                  )
                }
              >
                조사 요청에 담기
              </button>
            </div>
          ))}
        </>
      )}
      {state?.configured && (
        <button disabled={busy} onClick={() => void sync(false)}>
          게시물 새로고침
        </button>
      )}
      <details>
        <summary>
          {state?.configured ? "인증 갱신" : "Meta 프로 계정 연결"}
        </summary>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void sync(true);
          }}
        >
          <label>
            Instagram 사용자 ID
            <input
              required
              value={account}
              onChange={(e) => setAccount(e.target.value)}
              inputMode="numeric"
            />
          </label>
          <label>
            Instagram Login 액세스 토큰
            <input
              required
              value={token}
              type="password"
              autoComplete="off"
              onChange={(e) => setToken(e.target.value)}
            />
          </label>
          <small>
            계정·게시물 조회 성공 후 Windows 사용자 키로 암호화해 저장합니다.
          </small>
          <button disabled={busy}>권한 확인 후 연결</button>
        </form>
      </details>
      {error && <p role="alert">{error}</p>}
    </details>
  );
}
function RunCard({
  run,
  act,
}: {
  run: ProjectRun;
  act: (
    id: string,
    action: string,
    stepId?: string,
    answer?: string,
  ) => Promise<void>;
}) {
  const [input, setInput] = useState(""),
    [busy, setBusy] = useState(false);
  const active = activeSteps(run),
    next = active[0];
  async function control(action: string, stepId?: string) {
    setBusy(true);
    try {
      await act(run.id, action, stepId, input);
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="ops-card ops-run" open={next ? true : undefined}>
      <summary>
        {run.title}{" "}
        <small>
          {run.mode === "codex"
            ? "로컬 Codex"
            : run.mode === "connected"
              ? "기존 계정"
              : "팀 Gmail"}{" "}
          · {run.stages.filter((s) => s.status === "done").length}/
          {run.stages.length} ·{" "}
          {run.paused
            ? "일시정지"
            : active.length > 1
              ? "병렬 배정 " + active.length + "명"
              : next
                ? stepLabels[next.status]
                : "완료"}
        </small>
      </summary>
      <p className="ops-meta">
        {new Date(run.at).toLocaleString("ko-KR")} 시작
      </p>
      <p>{run.brief}</p>
      <ol>
        {run.stages.map((s) => (
          <li key={s.id}>
            <b>{s.role}</b> · {s.work}
            <small>
              {stepLabels[s.status]}
              {s.started && s.finished
                ? " · " +
                  Math.max(
                    0,
                    Math.round(
                      (Date.parse(s.finished) - Date.parse(s.started)) / 1000,
                    ),
                  ) +
                  "초"
                : ""}
              {s.detail ? " · " + s.detail : ""}
            </small>
            {s.threadId && (
              <a href={"/#mail/" + s.threadId}>실제 Gmail 대화 →</a>
            )}
            {s.result && (
              <details>
                <summary>결과 보기</summary>
                <pre>{s.result}</pre>
              </details>
            )}
          </li>
        ))}
      </ol>
      {active.length > 1 && (
        <a href={"#room/" + run.id}>참가자별 회신 확인 및 인계 ›</a>
      )}
      {next && (
        <div className="ops-actions">
          <button
            disabled={busy}
            onClick={() => void control(run.paused ? "resume" : "pause")}
          >
            {run.paused ? "다음 인계 재개" : "다음 인계 일시정지"}
          </button>
          {next.status === "attention" && (
            <button
              disabled={busy}
              onClick={() => void control("retry", next.id)}
            >
              현재 단계 재확인
            </button>
          )}
        </div>
      )}
      {run.mode !== "codex" && next?.threadId && (
        <details>
          <summary>회신을 직접 확인해 인계</summary>
          <textarea
            value={input}
            maxLength={4000}
            onChange={(e) => setInput(e.target.value)}
            placeholder="다음 담당자에게 공유할 결과만 입력하세요."
          />
          <button
            disabled={!input.trim() || busy}
            onClick={() => void control("accept", next.id)}
          >
            이 내용으로 단계 완료
          </button>
        </details>
      )}
    </details>
  );
}
export default function OperationsDesk({ feed }: { feed?: TeamFeed }) {
  const choices = projectChoices(feed?.tasks || []),
    [id, setId] = useState("hub"),
    [mode, setMode] = useState<"codex" | "mail">("codex"),
    [brief, setBrief] = useState(""),
    [runs, setRuns] = useState<ProjectRun[]>([]),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const requestId = useRef<{ sig: string; id: string } | undefined>(undefined),
    current = choices.find((p) => p.id === id) || choices[0];
  const task = current.match
    ? feed?.tasks.find((t) => t.title.includes(current.match))
    : undefined;
  async function refresh() {
    const v = await request("/api/projects");
    setRuns(v.runs);
  }
  useEffect(() => {
    let alive = true;
    const poll = () => {
      if (document.hidden) return;
      request("/api/projects")
        .then((v) => {
          if (alive) setRuns(v.runs);
        })
        .catch((e) => {
          if (alive) setError(e.message);
        });
    };
    poll();
    const timer = setInterval(poll, 5000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);
  async function start(e: FormEvent) {
    e.preventDefault();
    if (busy || !brief.trim()) return;
    setBusy(true);
    setError("");
    try {
      const sig = JSON.stringify([id, mode, brief]);
      if (requestId.current?.sig !== sig)
        requestId.current = { sig, id: crypto.randomUUID() };
      await request("/api/projects", {
        action: "start",
        id: requestId.current.id,
        project: id,
        mode,
        brief: brief.trim(),
      });
      requestId.current = undefined;
      setBrief("");
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function act(
    runId: string,
    action: string,
    stepId?: string,
    answer?: string,
  ) {
    setError("");
    try {
      await request("/api/projects", { id: runId, action, stepId, answer });
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <div className="ops-desk">
      <section className="ops-card">
        <h2>프로젝트별 역할 분담</h2>
        <form onSubmit={start}>
          <label>
            프로젝트
            <select value={id} onChange={(e) => setId(e.target.value)}>
              {choices.map((p) => (
                <option value={p.id} key={p.id}>
                  {p.title}
                </option>
              ))}
            </select>
          </label>
          <p>{current.goal}</p>
          {task && (
            <details>
              <summary>현재 Notion 상태 · {task.state || "미지정"}</summary>
              <p>{task.role}</p>
              <p>{task.next}</p>
              <a href={"/#doc/" + task.url.match(/[a-f0-9]{32}/i)?.[0]}>
                작업 원본 보기 →
              </a>
            </details>
          )}
          <AgentDiagram
            key={current.id}
            steps={discussionPlan(
              current.stages.map((s) => s.role),
              current.stages,
            )}
          />
          <label>
            새로 맡길 일
            <textarea
              required
              maxLength={2000}
              value={brief}
              onChange={(e) => setBrief(e.target.value)}
              placeholder="새 근거, 목표, 완료 조건을 입력하세요."
            />
          </label>
          <label>
            실행 경로
            <select
              value={mode}
              onChange={(e) => setMode(e.target.value as typeof mode)}
            >
              <option value="codex">이 PC의 Codex 역할 협업</option>
              <option value="mail">실제 팀 Gmail 자동 인계</option>
            </select>
          </label>
          {mode === "mail" ? (
            <p>
              Cue의 배정문이 도착하면 각 담당자에게 요청을 보냅니다. 모든
              담당자의 회신이 모이면 Cue가 결과를 종합합니다.
              <br />
              {Array.from(
                new Set<import("@/lib/operating-guide").ActiveRole>([
                  "Cue",
                  ...current.stages.map((s) => s.role),
                ]),
              )
                .map((role) => role + " · " + teamMailRoute(role).recipient)
                .join(" · ")}
            </p>
          ) : (
            <p>
              Cue가 배정한 담당 작업은 로컬 실행 대기열에 등록됩니다. 포함
              사용량 확인이 필요하면 대기열을 유지합니다.
            </p>
          )}
          <button className="ops-primary" disabled={busy || !brief.trim()}>
            {busy
              ? "등록 중…"
              : mode === "mail"
                ? "팀 메일 발송 및 순차 인계 시작"
                : "Codex 협업 시작"}
          </button>
        </form>
      </section>
      {error && (
        <p className="hub-alert" role="alert">
          {error}
        </p>
      )}
      <Instagram
        onBrief={(value) => {
          setId("instagram");
          setBrief(value);
        }}
      />
      <div className="section-title">
        <h2>실행 기록</h2>
      </div>
      {runs.length ? (
        runs.map((run) => <RunCard key={run.id} run={run} act={act} />)
      ) : (
        <p className="hub-empty">
          시작한 협업의 단계별 결과가 여기에 기록됩니다.
        </p>
      )}
    </div>
  );
}

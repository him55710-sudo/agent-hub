"use client";
import { memo, useEffect, useRef, useState, type FormEvent } from "react";
import type { ActiveRole } from "@/lib/operating-guide";
import type { LiveMessage, LiveSnapshot } from "@/lib/live-types";
import { applyLivePatch, type LivePatch } from "@/lib/live-patch";
import { MarkdownBody } from "./HubDocument";
import "./live.css";

const roleLabel: Record<ActiveRole, string> = {
  Cue: "조율",
  Pickle: "검수",
  Dot: "개발",
  Vooy: "근거 확인",
  Instinct: "탐색",
  Poke: "정리",
};
const displayRole = (role: string) =>
  role in roleLabel ? "Codex · " + roleLabel[role as ActiveRole] : role;
const labels = {
  idle: "대기 중",
  working: "작업 중",
  waiting: "확인 요청",
  offline: "연결 확인",
};
const LiveEntry = memo(function LiveEntry({ message: m }: { message: LiveMessage }) {
  if (m.kind === "activity") return (
    <details className="live-activity">
      <summary>{displayRole(m.from)} · 작업 기록{m.streaming ? " · 실행 중" : ""}</summary>
      <pre>{m.body}</pre>
    </details>
  );
  return (
    <article className={"live-message " + (m.from === "오너" ? "mine" : "")}>
      <header>
        {m.from !== "오너" && <span>✳</span>}
        <b>{displayRole(m.from)}</b>
        <span>→ {m.to === "ALL" ? "Codex 팀" : displayRole(m.to)}</span>
        <time>{new Date(m.at).toLocaleTimeString("ko-KR", {hour:"2-digit",minute:"2-digit"})}</time>
      </header>
      <MarkdownBody text={m.body || "답변 작성 중…"} />
      <small>{m.streaming ? "● 작성 중" : m.state === "queued" ? "전달 대기" : m.state === "delivered" ? "세션에 전달됨" : m.state === "failed" ? "전달 확인 필요 · 작업 기록 확인 후 다시 요청하세요" : ""}</small>
    </article>
  );
});
async function post(value: object) {
  const r = await fetch("/api/live", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(value),
  });
  const v = await r.json();
  if (!r.ok) throw Error(v.error);
  return v;
}
export default function LiveWorkspace() {
  const [state, setState] = useState<LiveSnapshot>({
    rooms: [],
    approvals: [],
    connection: { ready: false, detail: "첫 요청에서 Codex에 연결합니다" },
  });
  const [roomId, setRoomId] = useState("");
  const [target, setTarget] = useState<ActiveRole | "ALL">("ALL");
  const [body, setBody] = useState(""),
    [title, setTitle] = useState(""),
    [workspace, setWorkspace] = useState("");
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [online, setOnline] = useState(false),
    [newRoom, setNewRoom] = useState(false);
  const [reply, setReply] = useState("");
  const bottom = useRef<HTMLDivElement>(null),
    follow = useRef(true);
  const request = useRef<{ body: string; id: string } | undefined>(undefined);
  useEffect(() => {
    const events = new EventSource("/api/live/events");
    events.addEventListener("snapshot", (e) => {
      const value = JSON.parse((e as MessageEvent).data);
      setState(value);
      setOnline(true);
    });
    events.addEventListener("patch", (e) => {
      const patch: LivePatch = JSON.parse((e as MessageEvent).data);
      setState(previous => applyLivePatch(previous, patch));
      setOnline(true);
    });
    events.onerror = () => setOnline(false);
    return () => events.close();
  }, []);
  const room = state.rooms.find((r) => r.id === roomId) || state.rooms.at(-1);
  const messages =
    room?.messages.filter(
      (m) =>
        target === "ALL" ||
        m.from === target ||
        m.to === target ||
        m.to === "ALL",
    ) || [];
  const last = messages.at(-1);
  useEffect(() => {
    if (follow.current) bottom.current?.scrollIntoView({ block: "nearest" });
  }, [last?.body, messages.length]);
  async function create(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const v = await post({
        action: "create",
        id: crypto.randomUUID(),
        title,
        workspace: workspace.trim() || undefined,
      });
      setRoomId(v.room.id);
      setTitle("");
      setWorkspace("");
      setNewRoom(false);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function send(e: FormEvent) {
    e.preventDefault();
    if (!room || !body.trim() || busy) return;
    setBusy(true);
    setError("");
    try {
      const signature = JSON.stringify([room.id, target, body]);
      if (request.current?.body !== signature)
        request.current = { body: signature, id: crypto.randomUUID() };
      await post({
        action: "message",
        id: request.current.id,
        room: room.id,
        to: target,
        body,
      });
      request.current = undefined;
      setBody("");
      follow.current = true;
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function action(value: object) {
    setError("");
    try {
      await post(value);
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <div className="live-workspace">
      <header className="live-toolbar">
        <div>
          <span className={"live-dot " + (online ? "online" : "")} />
          <b>{!online ? "화면 재연결 중" : state.connection.ready ? "Codex 실행 연결됨" : "화면 연결됨"}</b>
          <small>현재 Codex 로그인 · 개발용 역할 세션 · {state.connection.detail}</small>
        </div>
        <button onClick={() => setNewRoom(!newRoom)}>＋ 프로젝트 대화</button>
      </header>
      {(newRoom || !state.rooms.length) && (
        <form className="live-create" onSubmit={create}>
          <label>
            프로젝트 이름
            <input
              required
              maxLength={100}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="함께 만들 프로젝트"
            />
          </label>
          <label>
            작업 폴더
            <input
              value={workspace}
              onChange={(e) => setWorkspace(e.target.value)}
              placeholder="비워두면 이 프로젝트의 작업 폴더를 만듭니다"
            />
          </label>
          <button disabled={busy}>대화방 만들기</button>
        </form>
      )}
      {state.rooms.length > 0 && (
        <div className="live-room-picker">
          <label>
            프로젝트
            <select
              value={room?.id}
              onChange={(e) => {
                setRoomId(e.target.value);
                follow.current = true;
              }}
            >
              {state.rooms.map((r) => (
                <option value={r.id} key={r.id}>
                  {r.title}
                </option>
              ))}
            </select>
          </label>
          <details>
            <summary>작업 폴더</summary>
            <p>{room?.workspace}</p>
            <p>
              파일 수정과 명령 실행은 이 PC에서 이 폴더를 기준으로 진행합니다.
            </p>
          </details>
        </div>
      )}
      {room && (
        <>
          <nav className="live-agents">
            <button
              aria-pressed={target === "ALL"}
              onClick={() => setTarget("ALL")}
            >
              <span className="live-all">✳</span>
              <b>팀 토의</b>
              <small>모두에게 전달</small>
            </button>
            {room.sessions.map((s) => (
              <button
                key={s.role}
                aria-pressed={target === s.role}
                onClick={() => setTarget(s.role)}
              >
                <span className="live-all">✳</span>
                <b>{displayRole(s.role)}</b>
                <small>
                  <i className={s.status} />
                  {labels[s.status]}
                </small>
              </button>
            ))}
          </nav>
          <div className="live-chat-heading">
            <div>
              <h2>
                {target === "ALL"
                  ? "함께 논의하기"
                  : displayRole(target) + " 대화"}
              </h2>
              <small>
                {room.paused
                  ? "자동 전달 일시정지"
                  : "작업 중에도 새 메시지를 보낼 수 있습니다"}
              </small>
            </div>
            <div>
              <button
                onClick={() =>
                  void action({
                    action: room.paused ? "resume" : "pause",
                    id: room.id,
                  })
                }
              >
                {room.paused ? "전달 재개" : "전달 잠시 멈춤"}
              </button>
              <button
                onClick={() =>
                  void action({
                    action: "stop",
                    id: room.id,
                    role: target === "ALL" ? undefined : target,
                  })
                }
              >
                실행 중단
              </button>
            </div>
          </div>
          <div
            className="live-transcript"
            role="log"
            aria-label="실시간 대화"
            onScroll={(e) => {
              const el = e.currentTarget;
              follow.current =
                el.scrollHeight - el.scrollTop - el.clientHeight < 110;
            }}
          >
            {messages.map(m => <LiveEntry key={m.id} message={m} />)}
            {!messages.length && (
              <div className="live-welcome">
                <h3>
                  {target === "ALL"
                    ? "Codex 역할 세션이 함께 작업할 수 있습니다"
                    : displayRole(target) + "에게 요청하세요"}
                </h3>
                <p>
                  목표와 완료 조건을 알려주세요. 답변, 코드 실행과 에이전트 간
                  메시지가 여기에 나타납니다.
                </p>
              </div>
            )}
            <div ref={bottom} />
          </div>
          {state.approvals
            .filter((a) => a.roomId === room.id)
            .map((a) => (
              <section className="live-approval" key={a.id}>
                <b>{displayRole(a.role)}의 확인 요청</b>
                <pre>{a.body}</pre>
                {a.method === "item/tool/requestUserInput" ? (
                  <>
                    <textarea
                      aria-label="에이전트 질문에 답변"
                      value={reply}
                      onChange={(e) => setReply(e.target.value)}
                    />
                    <button
                      onClick={() =>
                        void action({
                          action: "approve",
                          id: a.id,
                          allow: true,
                          answer: reply,
                        })
                      }
                    >
                      답변 보내기
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      onClick={() =>
                        void action({
                          action: "approve",
                          id: a.id,
                          allow: true,
                        })
                      }
                    >
                      이 작업 허용
                    </button>
                    <button
                      onClick={() =>
                        void action({
                          action: "approve",
                          id: a.id,
                          allow: false,
                        })
                      }
                    >
                      거절
                    </button>
                  </>
                )}
              </section>
            ))}
          <form className="live-composer" onSubmit={send}>
            <textarea
              aria-label="실시간 메시지"
              maxLength={20000}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              placeholder={
                target === "ALL"
                  ? "팀 전체에게 요청하세요. 필요한 담당자끼리 직접 상의합니다."
                  : displayRole(target) + "에게 메시지 보내기"
              }
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                  e.preventDefault();
                  e.currentTarget.form?.requestSubmit();
                }
              }}
            />
            <footer>
              <small>
                Ctrl + Enter로 전송 · 작업과 기록은 창을 닫아도 이어집니다
              </small>
              <button disabled={busy || !body.trim()}>
                {busy ? "전달 중…" : "메시지 보내기 ↗"}
              </button>
            </footer>
          </form>
          {room.notion && <p className="live-connection">
            {room.notion.detail}{" "}
            {room.notion.pageId && <a href={"https://app.notion.com/p/"+room.notion.pageId.replaceAll("-","")} target="_blank" rel="noreferrer">Notion 원문 ↗</a>}
            {room.notion.state === "error" && <button onClick={()=>void action({action:"notes",id:room.id})}>기록 다시 시도</button>}
          </p>}
          {room.sessions.some((s) => s.detail && s.status === "offline") && (
            <p className="hub-alert">
              {room.sessions
                .filter((s) => s.status === "offline")
                .map((s) => displayRole(s.role) + " · " + s.detail)
                .join("\n")}
            </p>
          )}
        </>
      )}
      {error && (
        <p className="hub-alert" role="alert">
          {error}
        </p>
      )}
      {!state.connection.ready && (
        <p className="live-connection">{state.connection.detail}</p>
      )}
    </div>
  );
}

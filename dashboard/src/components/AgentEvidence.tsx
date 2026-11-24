"use client";
import { useEffect, useState, type FormEvent } from "react";
import { CAPABILITIES, type ActiveRole } from "@/lib/operating-guide";
import type { LocalJob, TeamFeed } from "@/lib/types";
type Entry = { id: string; title: string; body: string; at: string };
export default function AgentEvidence({
  role,
  feed,
  jobs,
  focusId,
}: {
  role: ActiveRole;
  feed?: TeamFeed;
  jobs: LocalJob[];
  focusId?: string;
}) {
  const info = CAPABILITIES[role],
    [entries, setEntries] = useState<Entry[]>([]),
    [body, setBody] = useState(""),
    [title, setTitle] = useState(""),
    [notice, setNotice] = useState(""),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    let alive = true;
    const refresh = () => fetch("/api/conversation-imports?role=" + role, { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => {
        if (alive) setEntries(d.entries || []);
      })
      .catch(() => {
        if (alive) setNotice("가져온 기록을 읽지 못했습니다.");
      });
    setEntries([]);
    void refresh();
    const timer = setInterval(() => { if (!document.hidden) void refresh(); }, 15000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [role]);
  const focused = entries.some(entry => entry.id === focusId);
  useEffect(() => {
    if (focused) document.getElementById("app-record-" + focusId)?.scrollIntoView({ block: "center" });
  }, [focusId, focused]);
  const messages = feed?.messages.filter((m) => m.from === role) || [];
  const mail = new Set(
    feed?.mail.filter((m) => m.role === role).map((m) => m.threadId || m.id),
  );
  const roleJobs = jobs.filter((j) => j.role === role);
  const completed = roleJobs.filter((j) => j.status === "completed");
  const failed = roleJobs.filter(
    (j) => j.status === "failed" || j.status === "interrupted",
  ).length;
  const durations = completed
    .map((j) => (Date.parse(j.updatedAt) - Date.parse(j.createdAt)) / 1000)
    .filter((v) => Number.isFinite(v) && v >= 0)
    .sort((a, b) => a - b);
  const middle = Math.floor(durations.length / 2);
  const median = durations.length
    ? Math.round(
        durations.length % 2
          ? durations[middle]
          : (durations[middle - 1] + durations[middle]) / 2,
      )
    : undefined;
  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await fetch("/api/conversation-imports", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role, title, body }),
      });
      const d = await r.json();
      if (!r.ok) throw Error(d.error);
      const list = await (
        await fetch("/api/conversation-imports?role=" + role)
      ).json();
      setEntries(list.entries);
      setBody("");
      setTitle("");
      setNotice("이 PC에 저장했습니다.");
    } catch (e) {
      setNotice((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="ops-evidence">
      <details className="ops-card" open>
        <summary>기능과 연결 근거</summary>
        <dl>
          <dt>강점</dt>
          <dd>{info.native}</dd>
          <dt>개발·확장</dt>
          <dd>{info.extension}</dd>
          <dt>관측된 작업</dt>
          <dd>{info.observed}</dd>
          <dt>사용량</dt>
          <dd>{info.limit}</dd>
          <dt>Instagram</dt>
          <dd>{info.instagram}</dd>
        </dl>
        <p className="ops-meta">
          현재 자료 · 팀 메일 {mail.size}개 스레드 · Notion 작성 표기{" "}
          {messages.length}건(대행 {messages.filter((m) => m.relayedBy).length}
          건)
        </p>
        <p className="ops-meta">
          이 PC의 Codex · 완료 {completed.length}건 · 실패·중단 {failed}건
          {median !== undefined
            ? " · 요청부터 완료까지 중앙값 " + median + "초 (대기 포함)"
            : ""}
        </p>
        <div className="ops-links">
          {info.sources.map(([label, url]) => (
            <a key={url} href={url} target="_blank" rel="noreferrer">
              {label} ↗
            </a>
          ))}
        </div>
      </details>
      <details className="ops-card" open={focused || undefined}>
        <summary>개인 앱에서 가져온 대화 · {entries.length}건</summary>
        <p>
          {role === "Cue" || role === "Vooy" || role === "Pickle" ? "BlueStacks에서 수신한 대화 화면이 여기에 보관됩니다. " : ""}
          대화를 직접 붙여 넣거나 TXT 파일을 선택할 수도 있습니다.
        </p>
        {entries.map((e) => (
          <details key={e.id} id={"app-record-" + e.id} open={e.id === focusId || undefined}>
            <summary>
              {e.title} · {new Date(e.at).toLocaleDateString("ko-KR")}
            </summary>
            <pre>{e.body}</pre>
          </details>
        ))}
        <form onSubmit={save}>
          <input
            aria-label="대화 제목"
            placeholder="대화 제목"
            value={title}
            maxLength={120}
            onChange={(e) => setTitle(e.target.value)}
          />
          <input
            aria-label="대화 텍스트 파일"
            type="file"
            accept=".txt,.md,text/plain"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              if (f.size > 800000) {
                setNotice("20만 자 이하의 텍스트 파일을 선택해 주세요.");
                return;
              }
              const value = await f.text();
              if (value.length > 200000) {
                setNotice("원문이 20만 자를 초과합니다.");
                return;
              }
              setTitle(f.name);
              setBody(value);
            }}
          />
          <textarea
            aria-label="개인 앱 대화 원문"
            placeholder="대화 원문"
            value={body}
            maxLength={200000}
            onChange={(e) => setBody(e.target.value)}
          />
          <button disabled={busy || !body.trim()}>원문 보관</button>
        </form>
        {notice && <p role="status">{notice}</p>}
      </details>
    </div>
  );
}

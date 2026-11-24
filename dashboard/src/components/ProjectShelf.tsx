"use client";
import SentFilePicker from "./SentFilePicker";
import { useCallback, useEffect, useRef, useState } from "react";
import type { FinalWork, Folder } from "@/lib/project-library";
import { titleOf } from "@/lib/project-library";
import type { ProjectRun } from "@/lib/project-plan";
export function useArchiveData<T>(url: string) {
  const [data, setData] = useState<T>(),
    [issue, setIssue] = useState("");
  const sequence = useRef(0);
  const refresh = useCallback(async () => {
    const id = ++sequence.current;
    try {
      const response = await fetch(url, { cache: "no-store" });
      const value = await response.json();
      if (!response.ok) throw Error(value.error);
      if (id === sequence.current) {
        setData(value);
        setIssue("");
      }
    } catch (e) {
      if (id === sequence.current) setIssue((e as Error).message);
    }
  }, [url]);
  useEffect(() => {
    setData(undefined);
    void refresh();
    const timer = setInterval(() => {
      if (!document.hidden) void refresh();
    }, 12000);
    return () => {
      sequence.current++;
      clearInterval(timer);
    };
  }, [refresh]);
  return { data, issue, refresh };
}
export function SaveResult({
  runId,
  stepId,
}: {
  runId: string;
  stepId: string;
}) {
  const [state, setState] = useState(""),
    [busy, setBusy] = useState(false);
  return (
    <div className="save-final">
      <button
        disabled={busy || state === "최종본에 보관됨"}
        onClick={async () => {
          setBusy(true);
          try {
            const r = await fetch("/api/project-files", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ runId, stepId }),
            });
            const d = await r.json();
            if (!r.ok) throw Error(d.error);
            setState("최종본에 보관됨");
          } catch (e) {
            setState((e as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        {state === "최종본에 보관됨" ? state : "최종본으로 보관"}
      </button>
      {state && state !== "최종본에 보관됨" && (
        <small role="alert">{state}</small>
      )}
    </div>
  );
}
export default function ProjectShelf({
  project,
  folders,
  runs,
}: {
  project?: string;
  folders: Folder[];
  runs: ProjectRun[];
}) {
  const { data, issue, refresh } = useArchiveData<{ items: FinalWork[] }>(
    "/api/project-files" +
      (project ? "?project=" + encodeURIComponent(project) : ""),
  );
  const [selected, setSelected] = useState(""),
    [session, setSession] = useState(""),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState("");
  const fileInput = useRef<HTMLInputElement>(null),
    attempt = useRef<
      { file: File; project: string; runId: string; id: string } | undefined
    >(undefined);
  const target = project || selected;
  const items = data?.items || [];
  async function upload() {
    const file = fileInput.current?.files?.[0];
    if (!file || !target) return;
    setBusy(true);
    setNotice("");
    try {
      const previous = attempt.current;
      if (
        !previous ||
        previous.file !== file ||
        previous.project !== target ||
        previous.runId !== session
      )
        attempt.current = {
          file,
          project: target,
          runId: session,
          id: crypto.randomUUID(),
        };
      const form = new FormData();
      form.set("id", attempt.current!.id);
      form.set("file", file);
      form.set("project", target);
      if (session) form.set("runId", session);
      const r = await fetch("/api/project-files", {
        method: "POST",
        body: form,
      });
      const d = await r.json();
      if (!r.ok) throw Error(d.error);
      fileInput.current!.value = "";
      attempt.current = undefined;
      setNotice("파일을 프로젝트에 보관했습니다.");
      await refresh();
    } catch (e) {
      setNotice((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="vault">
      <header className="library-heading">
        <h2>
          최종 작업물 <small>{items.length}</small>
        </h2>
      </header>
      {project && (
        <SentFilePicker
          project={project}
          title={folders.find((f) => f.id === project)?.title || ""}
          onSaved={refresh}
        />
      )}
      <details className="simple-disclosure">
        <summary>파일 올리기</summary>
        <form
          className="shelf-form"
          onSubmit={(e) => {
            e.preventDefault();
            void upload();
          }}
        >
          {!project && (
            <label>
              프로젝트
              <select
                required
                value={selected}
                onChange={(e) => {
                  setSelected(e.target.value);
                  setSession("");
                }}
              >
                <option value="">선택</option>
                {folders.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.title}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label>
            관련 대화
            <select
              value={session}
              onChange={(e) => setSession(e.target.value)}
            >
              <option value="">프로젝트에만 보관</option>
              {runs
                .filter((r) => r.project === target)
                .map((r) => (
                  <option key={r.id} value={r.id}>
                    {titleOf(r)}
                  </option>
                ))}
            </select>
          </label>
          <label>
            원본 파일
            <input type="file" required ref={fileInput} />
          </label>
          <button className="ink-button" disabled={busy || !target}>
            {busy ? "저장 중…" : "파일 보관"}
          </button>
        </form>
      </details>
      {notice && <p role="status">{notice}</p>}
      {issue && <p role="alert">{issue}</p>}
      <div className="final-grid">
        {items.map((item) => (
          <article key={item.id} className="final-card">
            <small>
              {folders.find((f) => f.id === item.project)?.title ||
                item.project}{" "}
              ·{" "}
              {item.origin === "agent"
                ? "에이전트 제출"
                : item.origin === "gmail"
                  ? "발송한 원본"
                  : item.origin === "owner"
                    ? "직접 올린 파일"
                    : "선택한 최종본"}
            </small>
            <h3>{item.title}</h3>
            <p>
              {item.role} ·{" "}
              {new Date(item.at).toLocaleDateString("ko-KR", {
                timeZone: "Asia/Seoul",
              })}
              {item.size
                ? " · " +
                  (item.size >= 1048576
                    ? (item.size / 1048576).toFixed(1) + " MB"
                    : Math.ceil(item.size / 1024) + " KB")
                : ""}
            </p>
            <footer>
              <a
                href={
                  item.url ||
                  "/api/project-files?id=" + encodeURIComponent(item.id)
                }
                target={item.url ? "_blank" : undefined}
                rel="noreferrer"
              >
                {item.url ? "제출 원본 열기 ↗" : "원본 다운로드 ↓"}
              </a>
              {item.runId && (
                <a
                  href={
                    "#room/" +
                    item.runId +
                    (item.stepId ? "/" + item.stepId : "")
                  }
                >
                  협의 보기
                </a>
              )}
              {item.sourceUrl && (
                <a href={item.sourceUrl} target="_blank" rel="noreferrer">
                  제출 메일 ↗
                </a>
              )}
            </footer>
          </article>
        ))}
      </div>
      {data && !items.length && (
        <p className="library-empty">
          보관된 최종본이 없습니다. 대화에서 완성된 결과를 선택하거나 원본
          파일을 올릴 수 있습니다.
        </p>
      )}
    </section>
  );
}

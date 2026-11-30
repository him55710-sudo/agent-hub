"use client";
import type { FinalWork } from "@/lib/project-library";
import { useState } from "react";
import type { RoundtableResponse, TeamFeed } from "@/lib/types";
import type { ProjectRun } from "@/lib/project-plan";
import { useArchiveData } from "./ProjectShelf";
import CommandCenter from "./CommandCenter";
import TeamDashboard from "./TeamDashboard";
import ProjectAgentRecords from "./ProjectAgentRecords";
import { notionId } from "./HubDocument";
export default function ProjectArchive({
  project,
  runs,
  feed,
  section = "records",
  documentUrl,
  linkedThreads = [],
}: {
  project?: string;
  runs: ProjectRun[];
  feed?: TeamFeed;
  section?: string;
  documentUrl?: string;
  linkedThreads?: string[];
}) {
  const { data, issue, refresh } = useArchiveData<RoundtableResponse>(
    "/api/roundtable?limit=200" +
      (project ? "&project=" + encodeURIComponent(project) : ""),
  );
  const [source, setSource] = useState("전체"),
    [query, setQuery] = useState(""),
    [input, setInput] = useState(""),
    [confirm, setConfirm] = useState(""),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState("");
  async function action(url: string, body: object) {
    setBusy(true);
    setNotice("");
    try {
      const r = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const d = await r.json();
      if (!r.ok) throw Error(d.error);
      setInput("");
      setConfirm("");
      setNotice("기록했습니다.");
      await refresh();
    } catch (e) {
      setNotice((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const base = project ? "#folder/" + project + "/" : "#archive/";
  const wanted = new Set(
    runs.flatMap((r) => r.stages.map((s) => s.threadId).filter(Boolean)),
  );
  for (const id of linkedThreads) wanted.add(id);
  const archived = useArchiveData<{ items: FinalWork[] }>(
    "/api/project-files" +
      (project ? "?project=" + encodeURIComponent(project) : ""),
  );
  const records = [
    ...(archived.data?.items || [])
      .filter((i) => i.origin === "gmail" && i.sourceUrl)
      .map((i) => ({
        key: i.id,
        source: "Gmail",
        by: i.role,
        to: "",
        body: i.title,
        at: i.at,
        title: i.title,
        url: i.sourceUrl!,
      })),
    ...(data?.messages || []).map((m) => ({
      key: "local" + m.rtId,
      source: "로컬",
      by: m.from,
      to: m.to.join(", "),
      body: m.body,
      at: m.at,
      title: m.rtId + " · " + m.status,
      url: "",
    })),
    ...(feed?.messages || [])
      .filter(
        (m) =>
          !project ||
          (documentUrl &&
            m.links.some(
              (l) =>
                notionId(l.url) === notionId(documentUrl) && !!notionId(l.url),
            )),
      )
      .map((m) => ({
        key: "notion" + m.rtId,
        source: "Notion",
        by: m.from,
        to: m.to.join(", "),
        body: m.body,
        at: m.at,
        title: m.rtId + " · " + m.status,
        url: m.blockId
          ? "https://www.notion.so/421f4aa1401481ffbb5ce9e412bdf442#" +
            m.blockId.replaceAll("-", "")
          : "",
      })),
    ...(feed?.mail || [])
      .filter((m) => !project || (m.threadId && wanted.has(m.threadId)))
      .map((m) => ({
        key: "mail" + m.id,
        source: "Gmail",
        by: m.role || "팀",
        to: "",
        body: m.snippet,
        at: m.at,
        title: m.subject,
        url: "#mail/" + m.threadId,
      })),
  ];
  function stamp(at: string) {
    return /KST/.test(at)
      ? Date.parse(at.replace(" ", "T").replace(" KST", "+09:00"))
      : Date.parse(at);
  }
  const visible = records
    .filter(
      (r) =>
        (source === "전체" || r.source === source) &&
        [r.by, r.to, r.body, r.title]
          .join(" ")
          .toLowerCase()
          .includes(query.toLowerCase()),
    )
    .sort((a, b) => stamp(b.at) - stamp(a.at));
  return (
    <section className="archives">
      {!project && (
        <nav className="project-tabs">
          <a
            aria-current={section === "records" ? "page" : undefined}
            href={base + "records"}
          >
            팀 원본
          </a>
          <a
            aria-current={section === "approvals" ? "page" : undefined}
            href={base + "approvals"}
          >
            승인 기록
          </a>
          <a
            aria-current={section === "connections" ? "page" : undefined}
            href={base + "connections"}
          >
            연동 관리
          </a>
        </nav>
      )}
      {project && section==="records" && <ProjectAgentRecords project={project}/>}
      {issue && <p role="alert">{issue}</p>}
      {notice && <p role="status">{notice}</p>}
      {!project && section === "advanced" ? (
        <div className="legacy-tools">
          <CommandCenter localMode />
        </div>
      ) : section === "connections" ? (
        <TeamDashboard
          initialSection="연동"
          embedded
          authorization={
            typeof window !== "undefined"
              ? new URLSearchParams(window.location.search).get("notion") ||
                undefined
              : undefined
          }
        />
      ) : section === "approvals" ? (
        <>
          <header className="library-heading">
            <h2>
              승인 대기 <small>{data?.approvals.pending.length || 0}</small>
            </h2>
            {!project && <a href="/api/roundtable/backup">로컬 기록 백업 ↓</a>}
          </header>
          <details className="simple-disclosure">
            <summary>승인 요청 작성</summary>
            <form
              className="shelf-form"
              onSubmit={(e) => {
                e.preventDefault();
                void action("/api/roundtable", {
                  from: "오너",
                  to: "All",
                  status: "오너승인대기",
                  body: input,
                  projectId: project,
                });
              }}
            >
              <label>
                승인이 필요한 내용
                <textarea
                  required
                  maxLength={1500}
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                />
              </label>
              <button className="ink-button" disabled={busy || !input.trim()}>
                요청 기록
              </button>
            </form>
          </details>
          {(data?.approvals.pending || []).map((a) => (
            <article key={a.rtId} className="final-card">
              <small>
                {a.rtId} · {a.from}
              </small>
              <h3>{a.title}</h3>
              <details>
                <summary>요청 원문</summary>
                <p>{a.body}</p>
              </details>
              {["APPROVED", "REJECTED"].map((s) => (
                <button
                  className="archive-action"
                  key={s}
                  disabled={busy}
                  onClick={() =>
                    confirm === s + a.rtId
                      ? void action("/api/approvals", {
                          rtId: a.rtId,
                          decision: s,
                          title: a.title,
                        })
                      : setConfirm(s + a.rtId)
                  }
                >
                  {s === "APPROVED" ? "승인" : "반려"}
                  {confirm === s + a.rtId ? " 확정" : ""}
                </button>
              ))}
            </article>
          ))}
          {data && !data.approvals.pending.length && (
            <p className="library-empty">대기 중인 승인 요청이 없습니다.</p>
          )}
          <h3>처리된 기록</h3>
          {Object.values(data?.approvals.decisions || {})
            .reverse()
            .map((d) => (
              <details className="source-row" key={d.rtId}>
                <summary>
                  <b>
                    {d.decision === "APPROVED" ? "승인" : "반려"} · {d.rtId}
                  </b>
                  <small>{d.at}</small>
                </summary>
                <p>
                  {data?.messages.find((m) => m.rtId === d.rtId)?.body ||
                    d.rtId}
                </p>
                <p>
                  {data?.messages.find((m) => m.rtId === d.byRtId)?.body ||
                    d.byRtId}
                </p>
              </details>
            ))}
          {data && !Object.keys(data.approvals.decisions).length && (
            <p className="library-empty">처리된 기록이 없습니다.</p>
          )}
        </>
      ) : (
        <>
          <div className="library-tools">
            <select
              aria-label="원본 종류"
              value={source}
              onChange={(e) => setSource(e.target.value)}
            >
              {["전체", "Notion", "Gmail", "로컬"].map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
            <input
              aria-label="원본 검색"
              placeholder="담당자나 내용 검색"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            {!project && <a href="/api/roundtable/backup">로컬 기록 백업 ↓</a>}
          </div>
          {documentUrl && (
            <a className="folder-back" href={"#doc/" + notionId(documentUrl)}>
              프로젝트 원본 문서 ↗
            </a>
          )}
          {visible.map((r) => (
            <details key={r.key} className="source-row">
              <summary>
                <div>
                  <small>
                    {r.source} · {r.by}
                    {r.to ? " → " + r.to : ""}
                  </small>
                  <b>
                    {r.source === "Gmail"
                      ? r.title
                      : r.body.split("\n")[0].slice(0, 100)}
                  </b>
                </div>
                <time>
                  {Number.isFinite(stamp(r.at))
                    ? new Date(stamp(r.at)).toLocaleDateString("ko-KR", {
                        timeZone: "Asia/Seoul",
                      })
                    : r.at}
                </time>
              </summary>
              <p>{r.body}</p>
              <small>
                {r.title} · {r.at}
              </small>
              {r.url && (
                <a
                  href={r.url}
                  target={r.url.startsWith("https:") ? "_blank" : undefined}
                  rel="noreferrer"
                >
                  원본 열기 ↗
                </a>
              )}
            </details>
          ))}
          {!visible.length && (
            <p className="library-empty">이 범위에 연결된 원본이 없습니다.</p>
          )}
        </>
      )}
      {!project && section !== "advanced" && (
        <details className="simple-disclosure">
          <summary>기록 관리 도구</summary>
          <a className="folder-back" href="#archive/advanced">
            라운드테이블 작성·실행 설정
          </a>
        </details>
      )}
    </section>
  );
}

"use client";
import { ProjectMap } from "./ProjectMap";
import { StatusEditor, StatusBadges } from "./ProjectStatus";
import {
  projectLifecycle,
  projectTask,
  statusNames,
  type Preferences,
} from "@/lib/project-lifecycle";
import type { Project } from "@/lib/operating-guide";
import { SourceRoomList } from "./SourceRooms";
import type { SourceRoom } from "@/lib/project-library";
import { useState } from "react";
import {
  activityOf,
  latestAt,
  titleOf,
  type Folder,
} from "@/lib/project-library";
import { participants, portrait, roleNames } from "@/lib/discussion";
import type { ProjectRun } from "@/lib/project-plan";
import type { TeamFeed, TeamTask } from "@/lib/types";
import type { ActiveRole } from "@/lib/operating-guide";
import { RoomComposer } from "./DiscussionRoom";
import ProjectShelf from "./ProjectShelf";
import ProjectArchive from "./ProjectArchive";
const date = (at: string) =>
  new Date(at).toLocaleDateString("ko-KR", {
    timeZone: "Asia/Seoul",
    month: "short",
    day: "numeric",
  });
export function FolderIndex({
  sources,
  folders,
  runs,
  compact,
  filters,
  changeFilters,
  tasks,
  preferences,
  onChange,
}: {
  folders: Project[];
  tasks: TeamTask[];
  preferences: Preferences;
  sources: SourceRoom[];
  runs: ProjectRun[];
  compact?: boolean;
  filters?: { term: string; status: string; cadence: string };
  changeFilters?: (value: { term: string; status: string; cadence: string }) => void;
  onChange: () => void;
}) {
  const term = filters?.term || "", statusFilter = filters?.status || "", cadenceFilter = filters?.cadence || "";
  const filtered = !!(term || statusFilter || cadenceFilter);
  const [form, setForm] = useState(false),
    [name, setName] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const counts = new Map<string, ProjectRun[]>();
  for (const r of runs)
    counts.set(r.project, [...(counts.get(r.project) || []), r]);
  const latest = new Map<string, string>();
  for (const r of [
    ...runs.map((r) => ({ project: r.project, at: latestAt(r) })),
    ...sources,
  ])
    if (r.at > (latest.get(r.project) || "")) latest.set(r.project, r.at);
  const lives = new Map(
    folders.map((f) => [
      f.id,
      projectLifecycle(
        f.id,
        projectTask(f, tasks),
        counts.get(f.id) || [],
        preferences[f.id],
        undefined,
        sources.some((s) => s.project === f.id),
      ),
    ]),
  );
  const sorted = folders
    .filter(
      (f) =>
        (!statusFilter || lives.get(f.id)?.status === statusFilter) &&
        (!cadenceFilter || lives.get(f.id)?.cadence === cadenceFilter),
    )
    .filter((f) => f.title.toLowerCase().includes(term.trim().toLowerCase()))
    .sort((a, b) =>
      (latest.get(b.id) || "").localeCompare(latest.get(a.id) || ""),
    );
  async function create() {
    setBusy(true);
    setError("");
    try {
      const r = await fetch("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: crypto.randomUUID(),
          action: "folder",
          title: name.trim(),
        }),
      });
      const d = await r.json();
      if (!r.ok) throw Error(d.error);
      await onChange();
      location.hash = "folder/" + d.folder.id;
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="folders">
      <header className="library-heading">
        <h2>
          {compact ? "최근 프로젝트" : "모든 프로젝트"}{" "}
          {!compact && <small role="status">{filtered ? sorted.length + " / " + folders.length : folders.length}</small>}
        </h2>
        {compact ? (
          <a href="#folders">폴더 전체 보기 →</a>
        ) : (
          <button
            className="ink-button"
            onClick={() => setForm(!form)}
            aria-expanded={form}
          >
            ＋ 새 프로젝트
          </button>
        )}
      </header>
      {!compact && (
        <input
          className="library-search"
          aria-label="프로젝트 찾기"
          value={term}
          onChange={(e) => changeFilters?.({ term: e.target.value, status: statusFilter, cadence: cadenceFilter })}
          placeholder="프로젝트 이름 검색"
        />
      )}
      {!compact && <details className="simple-disclosure">
        <summary>자동 분류 {sources.filter(room=>room.project && room.assignment==="automatic").length}건 · 미분류 {sources.filter(room=>!room.project).length}건</summary>
        <p className="library-empty">프로젝트 이름과 연결된 작업으로 대화·메일을 자동 정리합니다. 대화를 열어 프로젝트를 직접 지정할 수도 있습니다.</p>
        <SourceRoomList rooms={sources.filter(room=>!room.project)}/>
      </details>}
      {!compact && (
        <div className="life-filters">
          <select
            aria-label="진행 상태로 필터"
            value={statusFilter}
            onChange={(e) => changeFilters?.({ term, status: e.target.value, cadence: cadenceFilter })}
          >
            <option value="">모든 진행 상태</option>
            {Object.entries(statusNames).map(([k, v]) => (
              <option value={k} key={k}>
                {v}
              </option>
            ))}
          </select>
          <select
            aria-label="운영 유형으로 필터"
            value={cadenceFilter}
            onChange={(e) => changeFilters?.({ term, status: statusFilter, cadence: e.target.value })}
          >
            <option value="">모든 운영 유형</option>
            <option value="ongoing">계속 운영</option>
            <option value="finite">기간형</option>
            <option value="unknown">운영 유형 미지정</option>
          </select>
          {filtered && <button className="filter-reset" onClick={() => changeFilters?.({ term: "", status: "", cadence: "" })}>필터 초기화</button>}
        </div>
      )}
      {form && (
        <form
          className="shelf-form"
          onSubmit={(e) => {
            e.preventDefault();
            void create();
          }}
        >
          <label>
            새 프로젝트 이름
            <input
              required
              maxLength={90}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <button disabled={!name.trim() || busy}>폴더 만들기</button>
        </form>
      )}
      {error && <p role="alert">{error}</p>}
      <div className="folder-grid">
        {(compact ? sorted.slice(0, 3) : sorted).map((f) => {
          const group = counts.get(f.id) || [],
            active = group.filter(
              (r) => !r.paused && r.stages.some((s) => s.status !== "done"),
            );
          const total =
            group.length + sources.filter((s) => s.project === f.id).length;
          return (
            <a className="folder-card" key={f.id} href={"#folder/" + f.id}>
              <div className="folder-top">
                <span className="folder-symbol" aria-hidden="true" />
                <small>
                  {active.length ? "진행 " + active.length : "대화 " + total}
                </small>
              </div>
              <h3>{f.title}</h3>
              <StatusBadges life={lives.get(f.id)!} />
              <p>
                {active.length
                  ? activityOf(active[0])
                  : total
                    ? total + "개 대화방"
                    : "새 대화 시작"}
              </p>
            </a>
          );
        })}
      </div>
      {!sorted.length && <p className="library-empty">{filtered ? "이 조건에 맞는 프로젝트가 없습니다. 검색어나 진행 상태를 변경해 보세요." : "표시할 프로젝트가 없습니다."}</p>}
    </section>
  );
}
export function SessionList({
  runs,
  role,
  grouped = false,
}: {
  runs: ProjectRun[];
  role?: ActiveRole;
  grouped?: boolean;
}) {
  const visible = runs
    .filter((r) => !role || r.stages.some((s) => s.role === role))
    .sort((a, b) => latestAt(b).localeCompare(latestAt(a)));
  const groups = new Map<string, ProjectRun[]>();
  for (const r of visible) {
    const k = grouped ? r.project : "";
    groups.set(k, [...(groups.get(k) || []), r]);
  }
  return (
    <div className="inbox-list">
      {Array.from(groups, ([key, sessions]) => (
        <section key={key}>
          {grouped && (
            <h3>
              <a href={"#folder/" + key}>
                {sessions[0].title} <small>{sessions.length}</small>
              </a>
            </h3>
          )}
          {sessions.map((r) => {
            const stage = r.stages.find((s) => s.status !== "done");
            const last = r.stages.filter((s) => s.result).at(-1);
            const roles = Array.from(new Set(r.stages.map((s) => s.role)));
            return (
              <a className="session-row" key={r.id} href={"#room/" + r.id}>
                <div
                  className={"avatar-stack count-" + Math.min(roles.length, 3)}
                >
                  {roles.slice(0, 3).map((x) => (
                    <img key={x} src={portrait(x)} alt={x} />
                  ))}
                </div>
                <div className="session-copy">
                  <small>{roles.join(" · ")}</small>
                  <b>{titleOf(r)}</b>
                  <p>
                    {stage?.detail || last?.result?.split("\n")[0] || r.brief}
                  </p>
                </div>
                <div className="session-state">
                  <time>{date(latestAt(r))}</time>
                  <span>{activityOf(r)}</span>
                </div>
              </a>
            );
          })}
        </section>
      ))}
      {!visible.length && (
        <p className="library-empty">아직 대화방이 없습니다.</p>
      )}
    </div>
  );
}
export function FolderRoom({
  sources,
  folder,
  preferences,
  questionPanel,
  questionCount,
  tab,
  focusRole,
  runs,
  folders,
  tasks,
  feed,
  pokeConfigured,
  onRefresh,
}: {
  folder: Project;
  questionPanel: React.ReactNode;
  questionCount: number;
  preferences: Preferences;
  tab: string;
  focusRole?: ActiveRole;
  runs: ProjectRun[];
  folders: Folder[];
  sources: SourceRoom[];
  tasks: TeamTask[];
  feed?: TeamFeed;
  pokeConfigured: boolean;
  onRefresh: () => void;
}) {
  const group = runs.filter((r) => r.project === folder.id),
    [filter, setFilter] = useState("");
  const task = projectTask(folder, tasks);
  const linked = sources.filter((s) => s.project === folder.id);
  const life = projectLifecycle(
    folder.id,
    task,
    group,
    preferences[folder.id],
    undefined,
    linked.length > 0,
  );
  const prefix = "#folder/" + folder.id;
  const current = tab || "rooms";
  return (
    <section className="project-interior">
      <a href="#folders" className="folder-back">
        ‹ 프로젝트 폴더
      </a>
      <header className="project-hero">
        <span className="folder-symbol" aria-hidden="true" />
        <div>
          <h2>{folder.title}</h2>
          <StatusBadges life={life} />
          <p>
            {group.length + linked.length}개 대화방
            {life.day ? " · 마감일 " + life.day : ""}
          </p>
        </div>
        <a href={prefix + "/new"} className="ink-button">
          ＋ 대화 시작
        </a>
      </header>
      <StatusEditor
        project={folder.id}
        life={life}
        preference={preferences[folder.id]}
        onRefresh={onRefresh}
      />
      <nav className="project-tabs">
        {[
          ["rooms", "대화방"],
          ["map", "에이전트 구조도"],
          [
            "questions",
            "확인 요청" + (questionCount ? " " + questionCount : ""),
          ],
          ["files", "최종 작업물"],
          ["records", "팀 원본"],
          ["approvals", "승인 기록"],
        ].map(([k, l]) => (
          <a
            key={k}
            href={prefix + "/" + k}
            aria-current={
              current === k || (current === "new" && k === "rooms")
                ? "page"
                : undefined
            }
          >
            {l}
          </a>
        ))}
      </nav>
      {current === "new" ? (
        <RoomComposer
          key={folder.id + (focusRole || "")}
          fixedProject={folder}
          folders={folders}
          initialRole={focusRole}
          pokeConfigured={pokeConfigured}
          tasks={tasks}
          onSent={(id) => {
            onRefresh();
            location.hash = "room/" + id;
          }}
        />
      ) : current === "questions" ? (
        questionPanel
      ) : current === "map" ? (
        <ProjectMap folder={folder} runs={group} />
      ) : current === "files" ? (
        <ProjectShelf project={folder.id} folders={folders} runs={group} />
      ) : current === "records" || current === "approvals" ? (
        <ProjectArchive
          key={folder.id + current}
          project={folder.id}
          runs={group}
          feed={feed}
          section={current}
          documentUrl={task?.url}
          linkedThreads={linked
            .filter((s) => s.kind === "mail")
            .map((s) => s.id)}
        />
      ) : (
        <>
          <div className="agent-dock">
            {participants.map((a) => (
              <a key={a} href={prefix + "/new/" + a}>
                <img alt="" src={portrait(a)} />
                <b>{a}</b>
                <small>{roleNames[a]}</small>
              </a>
            ))}
          </div>
          <header className="library-heading">
            <h2>대화방</h2>
            <select
              aria-label="대화방 참가자"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            >
              <option value="">모든 참가자</option>
              {participants.map((p) => (
                <option key={p}>{p}</option>
              ))}
            </select>
          </header>
          <SourceRoomList
            rooms={linked.filter((s) => !filter || s.role === filter)}
          />
          {(group.length > 0 || !linked.length) && (
            <SessionList
              runs={group}
              role={participants.find((p) => p === filter)}
            />
          )}
        </>
      )}
    </section>
  );
}

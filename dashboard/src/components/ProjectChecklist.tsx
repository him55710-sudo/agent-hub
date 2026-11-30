"use client";

import { useMemo, useState } from "react";
import { checklistStatus, checklistSteps, checklistTitle, completionDay, projectCompletion, type ChecklistNote, type ChecklistStatus } from "@/lib/project-checklist";
import type { ProjectRun } from "@/lib/project-plan";
import "./project-checklist.css";

const dateLabel = new Intl.DateTimeFormat("ko-KR", {timeZone: "Asia/Seoul", year: "numeric", month: "long", day: "numeric", weekday: "short"});
const timeLabel = new Intl.DateTimeFormat("ko-KR", {timeZone: "Asia/Seoul", hour: "2-digit", minute: "2-digit"});
const filters = [["all", "전체"], ["active", "진행 중"], ["hold", "보류"], ["complete", "완료"]] as const;
type Filter = typeof filters[number][0];
const statusText: Record<ChecklistStatus, string> = {complete: "완료", hold: "보류", active: "진행 중"};
type Entry = { run: ProjectRun; state: ChecklistStatus; completedAt?: string };

function notionRecord(run: ProjectRun, notes: Record<string, ChecklistNote>) {
  const final = run.council?.rounds.findLast(round => round.agenda === "finalVote" && round.locked);
  const ids = final ? ["KIRIO-COMPLETE " + final.id, final.id] : run.stages.filter(step => step.status === "done").map(step => step.id).reverse();
  const note = ids.map(id => notes[id]).find(item => item?.state === "saved" && /^[a-f\d]{32}$/i.test(item.pageId?.replaceAll("-", "") || ""));
  return note?.pageId ? "https://www.notion.so/" + note.pageId.replaceAll("-", "") : undefined;
}

function ChecklistItem({ entry, notes }: { entry: Entry; notes: Record<string, ChecklistNote> }) {
  const [open, setOpen] = useState(false);
  const { run, state, completedAt } = entry;
  const steps = checklistSteps(run);
  const note = notionRecord(run, notes);
  const completed = steps.filter(step => step.checked).length;
  return <details className="checklist-item" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>
      <span className="checklist-mark" data-state={state} aria-hidden="true">{state === "complete" ? "✓" : state === "hold" ? "–" : ""}</span>
      <span className="checklist-item-main">
        <strong>{checklistTitle(run)}</strong>
        <small>{state === "complete" && completedAt ? <time dateTime={completedAt}>{timeLabel.format(new Date(completedAt))} 완료</time> : statusText[state]}
          {steps.length > 0 && <> · {completed}/{steps.length} {run.council ? "회차 종료" : "단계 완료"}</>}
        </small>
      </span>
      <span className="checklist-chevron" aria-hidden="true">⌄</span>
    </summary>
    {open && <div className="checklist-details">
      {run.council?.internalDraft && <p>내부 초안 검증</p>}
      {steps.length > 0 && <ol>{steps.map(step => <li key={step.id}>
        <span className="checklist-step-mark" data-done={step.checked} aria-hidden="true">{step.checked ? "✓" : ""}</span>
        <div><strong>{step.label}</strong><small>{step.status}{step.at && <> · <time dateTime={step.at}>{dateLabel.format(new Date(step.at))} {timeLabel.format(new Date(step.at))}</time></>}</small>
        {step.detail && <p>{step.detail}</p>}</div>
      </li>)}</ol>}
      <div className="checklist-links">
        <a href={"#" + (run.council ? "kirio/" : "room/") + run.id}>프로젝트 기록 열기</a>
        {note && <a href={note} target="_blank" rel="noreferrer">Notion 기록 ↗</a>}
      </div>
    </div>}
  </details>;
}

export default function ProjectChecklist({ runs, notes, ready, issue, reload }: {
  runs: ProjectRun[]; notes: Record<string, ChecklistNote>; ready: boolean; issue: string; reload: () => Promise<void>;
}) {
  const [filter, setFilter] = useState<Filter>("all");
  const groups = useMemo(() => {
    const entries = runs.filter(run => run.contextKind !== "personal" && (!run.contest || run.contest.kind === "entry" || run.contest.kind === "submission"))
      .map(run => ({run, state: checklistStatus(run), completedAt: projectCompletion(run)}))
      .filter(entry => filter === "all" || entry.state === filter);
    const open = entries.filter(entry => entry.state !== "complete").sort((a,b) => b.run.at.localeCompare(a.run.at));
    const dates = new Map<string, Entry[]>();
    for (const entry of entries.filter(entry => entry.state === "complete").sort((a,b) => (b.completedAt || "").localeCompare(a.completedAt || ""))) {
      const day = entry.completedAt && Number.isFinite(Date.parse(entry.completedAt)) ? completionDay(entry.completedAt) : "undated";
      const group = dates.get(day) || [];
      group.push(entry);
      dates.set(day, group);
    }
    return [
      ...(open.length ? [{ id: "open", label: filter === "hold" ? "보류" : filter === "active" ? "진행 중" : "진행 중 · 보류", entries: open }] : []),
      ...Array.from(dates, ([id, entries]) => ({id, label: id === "undated" ? "완료 시각 미기록" : dateLabel.format(new Date(id + "T12:00:00+09:00")), entries})),
    ];
  }, [runs, filter]);
  return <section className="project-checklist" aria-label="프로젝트 체크리스트">
    <div className="checklist-toolbar">
      <h1>프로젝트 체크리스트</h1>
      <a href="#command">팀에게 요청 →</a>
    </div>
    <div className="checklist-filters" role="group" aria-label="프로젝트 상태">
      {filters.map(([id,label]) => <button key={id} aria-pressed={filter === id} onClick={() => setFilter(id)}>{label}</button>)}
    </div>
    {issue && <div className="checklist-empty" role="status">{issue} <button onClick={() => void reload()}>다시 확인</button></div>}
    {!ready && !issue && <p className="checklist-empty" role="status">프로젝트 기록을 불러오는 중입니다.</p>}
    {ready && !groups.length && <p className="checklist-empty">이 상태의 프로젝트가 없습니다.</p>}
    {groups.map(group => <section className="checklist-group" key={group.id}>
      <h3>{group.label} <small>{group.entries.length}건</small></h3>
      {group.entries.map(entry => <ChecklistItem key={entry.run.id} entry={entry} notes={notes}/>)}
    </section>)}
  </section>;
}

"use client";
import { useState } from "react";
import {
  discussionPlan,
  portrait,
  roleNames,
  type PlannedAssignment,
} from "@/lib/discussion";
import {
  activeSteps,
  resultKind,
  stageState,
  type ProjectRun,
  type Step,
} from "@/lib/project-plan";
import type { ActiveRole, Project } from "@/lib/operating-guide";
import { CODEX_ROLES, codexRoleLabel } from "@/lib/codex-roles";

const positions: Record<number, number[][]> = {
  1: [[76, 50]],
  2: [
    [16, 50],
    [84, 50],
  ],
  3: [
    [50, 16],
    [81, 74],
    [19, 74],
  ],
  4: [
    [20, 21],
    [80, 21],
    [80, 79],
    [20, 79],
  ],
  5: [
    [50, 14],
    [84, 39],
    [73, 81],
    [27, 81],
    [16, 39],
  ],
};
type Node = PlannedAssignment | Step;
function recorded(s: Node): s is Step {
  return "status" in s;
}
export function AgentDiagram({
  steps,
  run,
  mode,
}: {
  steps: Node[];
  run?: ProjectRun;
  mode?: ProjectRun["mode"];
}) {
  const internal = (run?.mode || mode) === "codex";
  const [choice, setChoice] = useState<ActiveRole>();
  const coordinator = steps.find(s => s.phase === "plan")?.role;
  const coordinated = Boolean(coordinator);
  const roles = [...new Set(steps.map((s) => s.role))];
  const selected =
    choice && roles.includes(choice) ? choice : coordinator || roles[0];
  const peers = roles.filter((r) => r !== coordinator);
  const active = run ? activeSteps(run) : [];
  const center = peers.length === 1 ? [29, 50] : [50, 50];
  const live = steps.filter(recorded);
  function state(s: Node) {
    if (!recorded(s))
      return s.role === coordinator && coordinated
        ? "배정 · 종합"
        : roleNames[s.role];
    if (run?.paused && active.some((a) => a.id === s.id)) return "일시정지";
    return stageState(s);
  }
  const cueSteps = steps.filter((s) => s.role === coordinator);
  const cue =
    cueSteps.find((s) => recorded(s) && s.status !== "done") || cueSteps.at(-1);
  const detail = steps.filter((s) => s.role === selected);
  function node(role: ActiveRole, xy: number[]) {
    const s = role === coordinator ? cue! : steps.find((n) => n.role === role)!;
    const working = recorded(s) && active.some((n) => n.id === s.id);
    const collecting =
      s.phase === "synthesis" &&
      live.some(
        (n) => n.phase === "contribution" && active.some((a) => a.id === n.id),
      );
    const label = collecting
      ? run?.paused
        ? "일시정지"
        : "회신 수집"
      : state(s);
    return (
      <button
        type="button"
        key={role}
        className={"coord-node" + (role === coordinator ? " coord-center" : "")}
        style={{ left: xy[0] + "%", top: xy[1] + "%" }}
        aria-pressed={role === selected}
        onClick={() => setChoice(role)}
      >
        {internal ? <span className="internal-role-symbol" aria-hidden="true">✳</span> : <img alt="" src={portrait(role)} />}
        <strong>{internal ? CODEX_ROLES[role] : role}</strong>
        <small data-active={working && !run?.paused}>{label}</small>
      </button>
    );
  }
  if (!steps.length)
    return (
      <p className="library-empty">참가자가 정해지면 구조도가 표시됩니다.</p>
    );
  return (
    <div className="coord-diagram">
      <div className="coord-caption">
        <strong>
          {coordinated
            ? internal ? "Codex 내부 조율" : "실제 " + coordinator + " 중앙 조율"
            : roles.length === 1
              ? "에이전트 직접 호출"
              : "기존 순차 인계"}
        </strong>
        <small>
          {run
            ? live.filter((s) => s.status === "done").length +
              " / " +
              steps.length +
              "단계 완료"
            : "협업 예정 구성"}
        </small>
      </div>
      {coordinated ? (
        <div
          className="coord-canvas"
          role="group"
          aria-label={internal ? "Codex 내부 역할의 업무 배정 및 결과 회수 구조" : "실제 " + coordinator + " 중심 업무 배정 및 결과 회수 구조"}
        >
          <svg
            aria-hidden="true"
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
          >
            {peers.map((r, i) => {
              const xy = positions[peers.length][i],
                s = steps.find((n) => n.role === r)!;
              return (
                <line
                  key={r}
                  x1={center[0]}
                  y1={center[1]}
                  x2={xy[0]}
                  y2={xy[1]}
                  data-done={recorded(s) && s.status === "done"}
                />
              );
            })}
          </svg>
          {node(coordinator!, center)}
          {peers.map((role, i) => node(role, positions[peers.length][i]))}
        </div>
      ) : (
        <div className="coord-chain">
          {steps.map((s, i) => (
            <button
              type="button"
              key={i}
              aria-pressed={s.role === selected}
              onClick={() => setChoice(s.role)}
            >
              {internal ? <span className="internal-role-symbol" aria-hidden="true">✳</span> : <img src={portrait(s.role)} alt="" />}
              <b>{internal ? CODEX_ROLES[s.role] : s.role}</b>
              <small>{state(s)}</small>
              {i < steps.length - 1 && <i aria-hidden="true">›</i>}
            </button>
          ))}
        </div>
      )}
      <div className="coord-detail">
        <h4>
          {internal ? codexRoleLabel(selected) : selected}{" "}
          <small>
            {coordinated && selected === coordinator
              ? "중앙 조율자"
              : roleNames[selected]}
          </small>
        </h4>
        {detail.map((s, i) => (
          <div key={i}>
            <b>
              {s.phase === "plan"
                ? "업무 배정"
                : s.phase === "synthesis"
                  ? "최종 종합"
                  : "담당 업무"}
            </b>
            <p>{s.work.split("\n")[0]}</p>
            {recorded(s) && run && (
              <a href={"#room/" + run.id + "/" + s.id}>
                {resultKind(run, s)} · {state(s)} ›
              </a>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
export function ProjectMap({
  folder,
  runs,
}: {
  folder: Project;
  runs: ProjectRun[];
}) {
  const [selection, setSelection] = useState<string | null>(null);
  const options = runs.flatMap((run) =>
    [...new Set(run.stages.map((s) => s.turnId || run.id))]
      .reverse()
      .map((id) => ({
        key: run.id + "/" + id,
        run,
        brief: run.turns?.find((t) => t.id === id)?.brief || run.brief,
        steps: run.stages.filter((s) => (s.turnId || run.id) === id),
      })),
  );
  const current = options.find((o) =>
    o.steps.some((s) => activeSteps(o.run).some((a) => a.id === s.id)),
  );
  const view = options.find((o) => o.key === (selection ?? current?.key));
  const planned = folder.stages.length
    ? discussionPlan(
        folder.stages.map((s) => s.role),
        folder.stages,
      )
    : [];
  return (
    <section className="coord-panel">
      <div className="coord-heading">
        <div>
          <h3>에이전트 구조도</h3>
          <p>{view ? view.brief : "이 프로젝트의 기본 담당 구성"}</p>
        </div>
        <select
          aria-label="구조도로 볼 요청"
          value={view?.key || "plan"}
          onChange={(e) => setSelection(e.target.value)}
        >
          <option value="plan">기본 협업 구성</option>
          {options.map((o) => (
            <option value={o.key} key={o.key}>
              {o.brief.slice(0, 54)} ·{" "}
              {new Date(
                o.run.turns?.find((t) => o.key.endsWith("/" + t.id))?.at ||
                  o.run.at,
              ).toLocaleDateString("ko-KR", {
                timeZone: "Asia/Seoul",
                month: "short",
                day: "numeric",
              })}
            </option>
          ))}
        </select>
      </div>
      <AgentDiagram
        key={view?.key || folder.id}
        steps={view?.steps || planned}
        run={view?.run}
      />
    </section>
  );
}

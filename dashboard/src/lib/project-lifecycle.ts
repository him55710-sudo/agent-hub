import { eventDay, seoulDay } from "./planner";
import type { ProjectRun } from "./project-plan";
import type { TeamTask } from "./types";

export const statusNames = {
  scheduled: "예정",
  active: "진행 중",
  closed: "마감",
  unknown: "상태 미확인",
} as const;
export const cadenceNames = {
  ongoing: "계속 운영",
  finite: "기간형",
  unknown: "운영 유형 미지정",
} as const;
export type Preference = {
  status: "auto" | "scheduled" | "active" | "closed";
  cadence: "auto" | "ongoing" | "finite";
};
export type Preferences = Record<string, Preference>;
export const automatic: Preference = { status: "auto", cadence: "auto" };

export function projectTask(
  folder: { id: string; match?: string },
  tasks: TeamTask[],
) {
  return (
    tasks.find((t) => t.url.replaceAll("-", "").includes(folder.id)) ||
    (folder.match
      ? tasks.find((t) => t.title.includes(folder.match!))
      : undefined)
  );
}
export function projectLifecycle(
  id: string,
  task: TeamTask | undefined,
  runs: ProjectRun[],
  pref = automatic,
  now = new Date(),
  hasSource = false,
) {
  const cadence: keyof typeof cadenceNames =
    pref.cadence !== "auto"
      ? pref.cadence
      : ["hub", "alerts", "content"].includes(id)
        ? "ongoing"
        : ["hybrid", "heads-up", "reddit", "terminal", "instagram"].includes(
              id,
            ) || !!task?.deadline
          ? "finite"
          : "unknown";
  let status: keyof typeof statusNames = "unknown";
  let source = "진행 상태를 확인할 기록이 없습니다.";
  const deadline = task?.deadline || "";
  const day = eventDay(deadline);
  const timed = deadline.includes("T");
  const moment = timed
    ? Date.parse(
        /[zZ]$|[+-]\d\d:\d\d$/.test(deadline) ? deadline : deadline + "+09:00",
      )
    : NaN;
  const overdue = Boolean(
    day &&
      (Number.isFinite(moment) ? now.getTime() > moment : seoulDay(now) > day),
  );
  if (pref.status !== "auto") {
    status = pref.status;
    source = "직접 지정한 진행 상태";
  } else if (
    task &&
    /^(완료|마감|종료|done|closed|completed)$/i.test((task.state || "").trim())
  ) {
    status = "closed";
    source = "Notion · " + task.state;
  } else if (runs.some((r) => r.stages.some((s) => s.status !== "done"))) {
    status = "active";
    source = "진행 중이거나 일시정지된 대화가 있습니다.";
  } else if (
    task &&
    /^(시작 전|예정|대기|not started|scheduled|to do)$/i.test(
      (task.state || "").trim(),
    )
  ) {
    status = "scheduled";
    source = "Notion · " + task.state;
  } else if (
    task &&
    /^(진행 중|진행중|in progress|active)$/i.test((task.state || "").trim())
  ) {
    status = "active";
    source = "Notion · " + task.state;
  } else if (
    cadence === "ongoing" &&
    (runs.length || hasSource || id === "hub")
  ) {
    status = "active";
    source = "계속 운영하는 프로젝트의 활동 기록";
  } else if (!task && !runs.length && !hasSource) {
    status = "scheduled";
    source = "아직 프로젝트 활동이 없습니다.";
  }
  return { status, cadence, day, overdue, source };
}

import type { ActiveRole, Assignment } from "./operating-guide";
import { codexRoleLabel } from "./codex-roles";
export const participants: ActiveRole[] = [
  "Vooy",
  "Cue",
  "Pickle",
  "Instinct",
  "Dot",
  "Poke",
];
export const portrait = (role: string) =>
  "/portraits/" + role.toLowerCase() + "-hd.webp";
export const roleNames: Record<ActiveRole, string> = {
  Vooy: "근거 검증",
  Cue: "조율",
  Pickle: "검수",
  Instinct: "탐색",
  Dot: "제작",
  Poke: "전달",
};
export function selectParticipants(value: unknown): ActiveRole[] {
  if (
    !Array.isArray(value) ||
    !value.length ||
    value.length > participants.length ||
    new Set(value).size !== value.length ||
    value.some((r) => !participants.includes(r))
  )
    throw new Error("참가자를 한 명 이상 선택하세요.");
  return value.slice();
}
export type Phase = "plan" | "contribution" | "review" | "synthesis";
export type PlannedAssignment = Assignment & { phase?: Phase };
export function telegramDiscussionPlan(roles:ActiveRole[]):PlannedAssignment[]{
  const plan=discussionPlan(roles);
  if(roles.length<2)return plan;
  return [...plan.slice(0,-1),...roles.filter(role=>role!==plan[0].role).map(role=>({role,phase:"review" as const,work:"공유된 동료들의 실제 제안·작업 결과를 읽고, 동료 이름과 구체적인 안을 언급해 동의·반대·보완 의견을 내세요. 조건을 직접 검수하고 최종 선택과 필요한 수정을 제안하세요. 아직 받지 않은 자료를 기다린다는 말로 끝내지 마세요."})),plan.at(-1)!];
}
export function collaborationPlan(roles: ActiveRole[]): PlannedAssignment[] {
  const plan = discussionPlan(roles);
  if (roles.length < 2) return plan;
  const coordinator = plan[0].role;
  return [
    plan[0],
    { role: coordinator, phase: "contribution", work: roleNames[coordinator] + " 관점에서 담당 업무를 수행하고 실제 초안과 근거를 작성하세요." },
    ...plan.slice(1, -1),
    ...roles.map(role => ({ role, phase: "review" as const,
      work: "동료의 실제 초안을 읽고 이름과 구체적인 내용을 언급해 검토하세요. 오류와 개선점을 수정안으로 제시하고, 검증 가능한 근거를 남기세요." })),
    plan.at(-1)!,
  ];
}
export function discussionPlan(
  roles: ActiveRole[],
  assignments: Assignment[] = [],
  executor: "service" | "codex" = "service",
): PlannedAssignment[] {
  const name = (role: ActiveRole) => executor === "codex" ? codexRoleLabel(role) : role;
  const work = (role: ActiveRole) =>
    assignments.find((s) => s.role === role)?.work;
  if (roles.length === 1)
    return [
      {
        role: roles[0],
        work:
          work(roles[0]) || "요청을 수행하고 결과와 근거를 대화에 남겨 주세요.",
      },
    ];
  const coordinator = roles.includes("Cue") ? "Cue" : roles.includes("Dot") ? "Dot" : roles[0];
  const team = roles.filter((r) => r !== coordinator);
  const responsibilities = team
    .map((r) => name(r) + " · " + (work(r) || roleNames[r]))
    .join("\n");
  return [
    {
      role: coordinator,
      phase: "plan",
      work:
        "이번 요청을 우선해 완료 조건을 정하고, 아래 각 담당자가 독립적으로 수행할 지시를 이름별로 짧게 작성해 주세요. 각 담당자는 같은 배정문을 받습니다. autoss가 이 배정문을 각 담당자에게 전달합니다.\n" +
        responsibilities,
    },
    ...team.map((role) => ({
      role,
      phase: "contribution" as const,
      work:
        (work(role) ||
          roleNames[role] + " 관점에서 제안과 근거를 작성해 주세요.") +
        ` 이번 요청과 ${name(coordinator)}의 배정문에 맞춰 수행하고 결과를 ${name(coordinator)}에게 회신해 주세요.`,
    })),
    {
      role: coordinator,
      phase: "synthesis",
      work: [
        work("Cue"),
        "각 담당자의 실제 회신을 대조해 합의와 이견을 정리하고, 완료 조건을 확인해 최종 결과와 남은 일을 제출해 주세요.",
      ]
        .filter(Boolean)
        .join(" "),
    },
  ];
}
export function quotaNotice(text: string) {
  return /(?:HTTP\s*)?\b429\b|quota[_ -]?(?:exceeded|exhausted)|insufficient[_ -](?:quota|credits)|(?:rate|usage)[_ -]?limit(?:ed|[_ -](?:reached|exceeded))|(?:hit|reached|exceeded) (?:your |the |our )?(?:current |daily |weekly |monthly )?(?:usage|message|rate|credit) limit|out of messages|too many requests|(?:out of|not (?:have )?(?:enough|sufficient)) credits|(?:사용량|크레딧|요청 한도|사용 한도|메시지 한도|메시지 제한).{0,12}(?:소진|초과|도달|부족)/i.test(
    text,
  );
}

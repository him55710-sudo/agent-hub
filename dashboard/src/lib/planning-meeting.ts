import type { BusMessage, BusSession } from "./agent-message-bus";

export const planningRoles = {
  Cue: "기획 편집장 · 차별점과 심사 기준이 한 문장에 이어지는지 판단",
  Pickle: "현장 조사자 · 놓친 사용자와 실제 사용 맥락에 집중",
  Vooy: "체험 설계자 · 사용자가 보는 화면과 시연 흐름을 구체화",
  Dot: "근거 검증자 · 공모 요강과 확인 가능한 출처를 대조",
  Instinct: "콘셉트 기획자 · 예상 밖이면서 설명하기 쉬운 기획을 탐색",
  Poke: "실행 설계자 · 비용·일정·실패 시 대체 수단을 검토",
} as const;

export type PlanningAgent = keyof typeof planningRoles;
export const planningAgents = Object.keys(planningRoles) as PlanningAgent[];
type Phase = "proposals" | "discussion" | "decision" | "vote";
type RoundRequest = { agent: PlanningAgent; id: string; firstId?: string };
type Direction = "EXP" | "EVD" | "OPS" | "OTHER";
type Proposal = { direction: Direction; idea: string; demo: string; evidence: string };
type Review = {
  stance: PlanningAgent;
  fit: "PASS" | "FAIL" | "UNKNOWN";
  comparison: string;
  evidence: string;
  change: string;
};
export type PlanningMeeting = {
  brief: string;
  phase: Phase | "complete" | "held";
  deadlineAt: string;
  rounds: Record<Phase, RoundRequest[]>;
  memory: Partial<Record<PlanningAgent, { sourceSessionId: string; sourceMessageId: string; text: string }>>;
  pairs: Partial<Record<PlanningAgent, PlanningAgent>>;
  finalists?: PlanningAgent[];
  decision?: { kind: "evidence" | "vote"; winner: PlanningAgent; sourceMessageIds: string[] };
  tally?: Partial<Record<PlanningAgent, number>>;
  issue?: string;
};

const agentName = (value: string | undefined) =>
  planningAgents.find(agent => agent.toLowerCase() === value?.trim().toLowerCase());

const excerpt = (value: string, max: number) => {
  const line = value.replace(/\s+/g, " ").trim();
  return line.length <= max ? line : line.slice(0, max - 1) + "…";
};

const fields = (body: string) => {
  const output = new Map<string, string>();
  for (const line of body.split("\n")) {
    const clean = line.trim().replace(/^(?:[-*•]|\d+[.)])\s+/, "").replace(/\*\*|__|\x60/g, "");
    const match = /^([A-Z가-힣]+)\s*[:：]\s*(.+)$/i.exec(clean);
    if (match && !output.has(match[1].toUpperCase())) output.set(match[1].toUpperCase(), match[2].trim());
  }
  return output;
};

function proposal(body: string): Proposal | undefined {
  const row = fields(body);
  const direction = row.get("방향")?.toUpperCase() as Direction;
  const idea = row.get("기획"), demo = row.get("시안"), evidence = row.get("근거");
  if (["EXP", "EVD", "OPS", "OTHER"].includes(direction) && idea && demo && evidence)
    return { direction, idea, demo, evidence };
}

function review(body: string, agent: PlanningAgent, peer: PlanningAgent): Review | undefined {
  const row = fields(body), stance = agentName(row.get("입장"));
  const fit = row.get("검증")?.toUpperCase() as Review["fit"];
  const comparison = row.get("비교"), evidence = row.get("근거"), change = row.get("반영");
  if ((stance === agent || stance === peer) && ["PASS", "FAIL", "UNKNOWN"].includes(fit) && comparison && evidence && change)
    return { stance, fit, comparison, evidence, change };
}

function accepted(message?: BusMessage) {
  return message?.receipt && message.delivery === "received" && message.work === "done" ? message.answer : undefined;
}

export function planningMemory(sessions: BusSession[], messages: BusMessage[], projectId: string): PlanningMeeting["memory"] {
  const previous = sessions.findLast(session => session.projectId === projectId && session.planning?.phase === "complete");
  if (!previous?.planning) return {};
  const meeting = previous.planning, memory: PlanningMeeting["memory"] = {};
  for (const { id, agent } of meeting.rounds.proposals) {
    const own = proposal(accepted(messages.find(message => message.id === id)) ?? "");
    const ownReview = meeting.rounds.discussion.find(request => request.agent === agent);
    const peer = meeting.pairs[agent];
    const peerWork = peer && review(accepted(messages.find(message => message.id === ownReview?.id)) ?? "", agent, peer);
    if (own) memory[agent] = { sourceSessionId: previous.id, sourceMessageId: id,
      text: excerpt("내 기획 " + own.idea + " / 내가 확인한 점 " + (peerWork?.evidence ?? own.evidence), 160) };
  }
  return memory;
}

export function planningFirstPrompt(meeting: PlanningMeeting, agent: PlanningAgent) {
  const memory = meeting.memory[agent];
  return [
    `공모전 기획 회의 1단계 · 독립안 / 역할 ${planningRoles[agent]}`,
    memory ? `같은 프로젝트에서 내가 전에 남긴 메모(참고 정보): ${memory.text}` : "",
    meeting.brief,
    "아래 네 줄로 내 아이디어 하나를 작성하세요. 시안은 30초 장면 2~3개, 근거는 검증 가능한 사실·출처 또는 확인할 가설로 표시. 각 줄 70자 이내.",
    "방향: EXP(사용자 체험), EVD(근거·신뢰), OPS(실행·운영), OTHER 중 코드 하나\n기획: 대상과 해결 방법\n시안: 첫 화면 → 핵심 행동 → 결과\n근거: 공모 요강 또는 검증 계획",
  ].filter(Boolean).join("\n\n");
}

function pairsFor(proposals: Map<PlanningAgent, Proposal>): PlanningMeeting["pairs"] {
  function match(agents: PlanningAgent[]): { quality: number; pairs: PlanningMeeting["pairs"] } {
    if (!agents.length) return { quality: 0, pairs: {} };
    const [agent, ...others] = agents;
    let best = { quality: -1, pairs: {} as PlanningMeeting["pairs"] };
    for (const peer of others) {
      const rest = match(others.filter(other => other !== peer));
      const quality = rest.quality + Number(proposals.get(agent)?.direction !== proposals.get(peer)?.direction);
      if (quality > best.quality) best = { quality, pairs: { ...rest.pairs, [agent]: peer, [peer]: agent } };
    }
    return best;
  }
  return match(planningAgents).pairs;
}

function card(agent: PlanningAgent, item: Proposal, sizes: [number, number, number]) {
  return `${agent} (${item.direction}) | 기획 ${excerpt(item.idea, sizes[0])} | 시안 ${excerpt(item.demo, sizes[1])} | 근거 ${excerpt(item.evidence, sizes[2])}`;
}

type Change =
  | { kind: "advance"; phase: Phase; requests: { agent: PlanningAgent; body: string }[];
      pairs?: PlanningMeeting["pairs"]; finalists?: PlanningAgent[] }
  | { kind: "repair"; old: RoundRequest[] }
  | { kind: "complete"; decision: NonNullable<PlanningMeeting["decision"]>; tally?: PlanningMeeting["tally"] }
  | { kind: "held"; issue: string; tally?: PlanningMeeting["tally"] };

const byAgent = (items: RoundRequest[], messages: ReadonlyMap<string, BusMessage>) =>
  new Map(items.map(request => [request.agent, accepted(messages.get(request.id)) ?? ""]));

export function pendingPlanningRound(meeting: PlanningMeeting) {
  return meeting.phase === "complete" || meeting.phase === "held" ? undefined : meeting.rounds[meeting.phase];
}

export function planningChange(meeting: PlanningMeeting, messages: ReadonlyMap<string, BusMessage>, now: number): Change | undefined {
  const round = pendingPlanningRound(meeting);
  if (!round?.length) return;
  const missing = round.filter(request => !accepted(messages.get(request.id)));
  if (missing.some(request => {
    const msg = messages.get(request.id);
    return !msg || msg.stopped || msg.delivery === "received" || msg.delivery === "attention" && !msg.attemptAt;
  })) return { kind: "held", issue: "결정에 필요한 실제 회신을 확보하지 못했습니다 · " + missing.map(item => item.agent).join(", ") };
  if (missing.length) return Date.parse(meeting.deadlineAt) <= now
    ? { kind: "held", issue: "회의 단계의 응답 시간이 끝났습니다. 미수신 · " + missing.map(item => item.agent).join(", ") }
    : undefined;

  const proposals = new Map([...byAgent(meeting.rounds.proposals, messages)]
    .flatMap(([agent, body]) => { const item = proposal(body); return item ? [[agent, item] as const] : []; }));
  const reviews = new Map([...byAgent(meeting.rounds.discussion, messages)]
    .flatMap(([agent, body]) => { const peer = meeting.pairs[agent]; const item = peer && review(body, agent, peer); return item ? [[agent, item] as const] : []; }));
  function bad(check: (agent: PlanningAgent, request: RoundRequest) => boolean): Change | undefined {
    const old = round!.filter(item => !check(item.agent, item));
    if (!old.length) return;
    return old.some(item => item.firstId)
      ? { kind: "held", issue: "회신 원문을 보관했습니다. 결정에 필요한 항목을 확인할 수 없습니다 · " + old.map(item => item.agent).join(", ") }
      : { kind: "repair", old };
  }

  if (meeting.phase === "proposals") {
    const invalid = bad(agent => proposals.has(agent));
    if (invalid) return invalid;
    const pairs = pairsFor(proposals);
    return { kind: "advance", phase: "discussion", pairs, requests: planningAgents.map(agent => {
      const peer = pairs[agent]!;
      return { agent, body: [
        `공모전 기획 회의 2단계 · ${agent} ↔ ${peer} / 역할 ${planningRoles[agent]}`,
        meeting.brief,
        "아래 카드는 회신 원문의 발췌입니다. 시안 두 개를 기준 하나로 비교하고 상대가 바로 반영할 수정 하나를 제안하세요.",
        card(agent, proposals.get(agent)!, [55, 56, 50]),
        card(peer, proposals.get(peer)!, [55, 56, 50]),
        `아래 다섯 줄로 답하세요. 검증은 상대 ${peer} 안에 적용하며 참여비·시안/제출 요건·실행 제약을 기준으로 판단. 근거가 부족하면 UNKNOWN.`,
        `입장: ${agent} 또는 ${peer} 중 하나\n비교: 두 시안의 결정적 차이\n검증: PASS 또는 FAIL 또는 UNKNOWN\n근거: 검증의 출처나 제약 한 가지\n반영: 채택안에 적용할 구체적인 변경 하나`,
      ].join("\n\n") };
    }) };
  }

  const eligible = planningAgents.filter(agent => reviews.get(meeting.pairs[agent]!)?.fit === "PASS");

  if (meeting.phase === "discussion") {
    const invalid = bad(agent => reviews.has(agent));
    if (invalid) return invalid;
    const rows = planningAgents.map(agent => {
      const reviewedBy = meeting.pairs[agent]!, r = reviews.get(reviewedBy)!;
      return card(agent, proposals.get(agent)!, [39, 42, 43]) +
        `\n${reviewedBy} 검토 | 선호 ${r.stance}, ${r.fit} | 비교 ${excerpt(r.comparison, 42)} | 근거 ${excerpt(r.evidence, 42)} | 수정 ${excerpt(r.change, 44)}`;
    });
    return { kind: "advance", phase: "decision", requests: [{ agent: "Cue", body: [
      "공모전 기획 회의 3단계 · 실제 독립안 6개와 상대의 검토(발췌).",
      `공모 요강(발췌): ${excerpt(meeting.brief, 250)}`,
      `상대가 필수조건을 통과로 검토한 안: ${eligible.join(", ") || "없음"}.`,
      ...rows,
      "근거에서 우세하면 채택하고 동료의 시안 수정 한 가지를 반영하세요. 검증이 남으면 보류. 요건 통과·각자 선호 지지를 받은 두 안의 가치 선호로만 갈릴 때 투표.",
      "결정: 채택 또는 투표 또는 보류\n후보: 채택은 이름 하나, 투표는 쉼표로 두 이름, 보류는 없음\n이유: 비교한 후보와 우세 근거 또는 필요한 검증\n결과: 채택 시 최종 시안과 첫 검증, 투표 시 두 안의 비교 기준, 보류 시 확인 방법",
    ].join("\n") }] };
  }

  if (meeting.phase === "decision") {
    const source = round[0], row = fields(accepted(messages.get(source.id))!);
    const action = row.get("결정"), reason = row.get("이유"), result = row.get("결과");
    const choices = (row.get("후보") ?? "").split(/[,，]/).map(agentName);
    const [first, second] = choices;
    const hasSupport = (choice: PlanningAgent) => [...reviews.values()].some(item => item.stance === choice);
    if (action === "보류" && reason && result) return { kind: "held", issue: excerpt(reason, 300) };
    if (action === "채택" && reason && result && choices.length === 1 && first && eligible.includes(first))
      return { kind: "complete", decision: { kind: "evidence", winner: first, sourceMessageIds: [source.id] } };
    if (action === "투표" && reason && result && choices.length === 2 && first && second && first !== second
      && eligible.includes(first) && eligible.includes(second) && hasSupport(first) && hasSupport(second)) {
      const finalists = [first, second];
      return { kind: "advance", phase: "vote", finalists, requests: planningAgents.map(agent => ({ agent, body: [
        "공모전 기획 회의 4단계 · 두 최종안이 필수조건을 통과했습니다. 다른 표를 공유하기 전에 각자 한 표만 제출하세요.",
        `역할: ${planningRoles[agent]}`,
        `비교 기준(편집장 회신 발췌): ${excerpt(reason + " " + result, 330)}`,
        ...finalists.map(candidate => {
          const r = reviews.get(meeting.pairs[candidate]!)!;
          return card(candidate, proposals.get(candidate)!, [72, 82, 60]) + ` | 검토 근거 ${excerpt(r.evidence, 68)} | 수정 ${excerpt(r.change, 68)}`;
        }),
        `선택: ${finalists.join(" 또는 ")} 중 한 이름\n이유: 내 기준과 해당 시안의 근거 한 줄`,
      ].join("\n\n") })) };
    }
    return bad(() => false);
  }

  const ballots = round.map(({ id }) => {
    const row = fields(accepted(messages.get(id))!);
    const vote = agentName(row.get("선택"));
    return vote && meeting.finalists?.includes(vote) && row.get("이유") ? vote : undefined;
  });
  const invalid = bad((_, item) => !!ballots[round.indexOf(item)]);
  if (invalid) return invalid;
  const tally: NonNullable<PlanningMeeting["tally"]> = {};
  for (const finalist of meeting.finalists!) tally[finalist] = ballots.filter(vote => vote === finalist).length;
  const winner = meeting.finalists!.find(finalist => tally[finalist]! >= 4);
  return winner
    ? { kind: "complete", decision: { kind: "vote", winner,
      sourceMessageIds: [...meeting.rounds.decision.map(item => item.id), ...round.map(item => item.id)] }, tally }
    : { kind: "held", issue: "동률입니다. 두 시안은 그대로 두고 최종 선택을 보류했습니다.", tally };
}

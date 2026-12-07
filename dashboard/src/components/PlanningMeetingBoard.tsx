import type { BusMessage, BusSession } from "@/lib/agent-message-bus";
import { planningAgents, planningRoles } from "@/lib/planning-meeting";

const roundNames = {
  proposals: "독립안",
  discussion: "교차 토론",
  decision: "최종 판단",
  vote: "선택 투표",
};
const statusNames = { ...roundNames, complete: "결정 완료", held: "결정 보류" };

export default function PlanningMeetingBoard({ session, messages }: { session: BusSession; messages: BusMessage[] }) {
  const meeting = session.planning;
  if (!meeting) return null;
  const byId = new Map(messages.map(message => [message.id, message]));
  const source = meeting.rounds.decision[0];
  const judgment = source && byId.get(source.id)?.answer;
  return <section className="collab-board" aria-label="공모전 기획 회의">
    <header className="collab-heading"><div><h3>공모전 기획 회의</h3>
      <p role="status">{statusNames[meeting.phase]}{session.active ? "" : " · 일시정지"}</p></div></header>
    {meeting.issue && <p className="collab-note">{meeting.issue}</p>}
    {meeting.decision && <p className="direct-result"><strong>{meeting.decision.winner}안 채택</strong> · {meeting.decision.kind === "vote" ? "투표로 결정" : "근거와 시안 비교로 결정"}</p>}
    {meeting.tally && <p>{Object.entries(meeting.tally).map(([agent, count]) => `${agent} ${count}표`).join(" · ")}</p>}
    {judgment && <details open={meeting.phase === "complete" || meeting.phase === "held"}>
      <summary>Cue의 최종 판단 회신</summary><p className="direct-result">{judgment}</p></details>}
    <details><summary>공모 요강과 참가 역할</summary>
      <p className="direct-result">{meeting.brief}</p>
      <ul>{planningAgents.map(agent => <li key={agent}>
        <strong>{agent}</strong> · {planningRoles[agent]}
        {meeting.memory[agent] && <> · <a href={"#direct/" + meeting.memory[agent].sourceSessionId}>이전 회의 메모</a></>}
      </li>)}</ul>
    </details>
    {(Object.keys(roundNames) as Array<keyof typeof roundNames>).map(phase => {
      const round = meeting.rounds[phase];
      if (!round.length) return null;
      const received = round.filter(request => byId.get(request.id)?.receipt).length;
      return <details key={phase} open={meeting.phase === phase}>
        <summary>{roundNames[phase]} · 실제 회신 {received}/{round.length}</summary>
        {round.map(({ agent, id, firstId }) => {
          const message = byId.get(id), original = firstId ? byId.get(firstId) : undefined;
          return <article className="direct-result" key={agent}>
            <strong>{agent}{phase === "discussion" && meeting.pairs[agent] ? ` ↔ ${meeting.pairs[agent]}` : ""}</strong>
            {message?.answer ? <p>{message.answer}</p> : <p>{message?.issue ?? (message?.receipt ? "회신 확인 필요" : "회신 대기")}</p>}
            {original?.answer && <details><summary>형식 확인 전 회신</summary><p>{original.answer}</p></details>}
          </article>;
        })}
      </details>;
    })}
  </section>;
}

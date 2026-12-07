"use client";
import { useEffect, useRef, useState } from "react";
import { agendaNames, members } from "@/lib/kirio";
import { portrait } from "@/lib/discussion";
import HostedLinkSettings from "./HostedLinkSettings";
import type { activitySnapshot, ActivityEntry } from "@/lib/agent-activity";
import "./activity-desk.css";

type Snapshot = ReturnType<typeof activitySnapshot>;
const deliveryState: Record<string, string> = {
  sending: "전달 확인 중",
  prepared: "원문 입력됨",
  submitted: "발송 확인 · 회신 대기",
  uncertain: "과거 전송 상태 확인 필요",
  queued: "발송 대기",
  claimed: "전달 준비",
  sent: "발송 원문 확인",
  attention: "발송 보류",
  reply: "같은 요청의 회신 확인",
  accepted: "API 접수 · 회신 대기",
  dispatching:"전달 준비 중",
  delivered:"실제 대화 전달 · 회신 대기",
};
const stamp = (at?: string) =>
  at
    ? new Date(at).toLocaleString("ko-KR", {
        timeZone: "Asia/Seoul",
        month: "numeric",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      })
    : "기록 없음";
function displayBody(row: ActivityEntry) {
  return row.body
    .replace(
      /^Context part (\d+) for project request ([^.]+)\.[\s\S]*?Reference text follows:\n/,
      "참고 자료 $1 · 업무 번호 $2\n\n",
    )
    .replace(/^request_id\s*:?[^\n]+\n/gm, "")
    .replace(/^AH-DONE [^\n]+\n/gm, "")
    .replace(/\nAH-END\s*$/, "")
    .replace(/^VOTE:\s*YES\b/gm, "찬성")
    .replace(/^VOTE:\s*NO\b/gm, "반대")
    .replace(/^VOTE:\s*ABSTAIN\b/gm, "기권")
    .replace(/^ARTIFACT:/gm, "산출물")
    .replace(/^VERIFIED:/gm, "확인한 근거")
    .replace(/^RISK:/gm, "남은 위험")
    .replace(/^BLOCK:/gm, "진행 대기 사유");
}
function activityHeading(row: ActivityEntry) {
  if (row.direction === "incoming") return row.role + " → Hub";
  if (row.direction === "event") return row.role + " · 작업 전환";
  if (row.browserDelivery && row.browserDelivery !== "sent")
    return row.role + " · " + deliveryState[row.browserDelivery];
  return "Hub → " + row.role;
}
async function post(path: string, body: object) {
  const res = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) throw Error(data.error || "처리 결과를 확인하세요.");
  return data;
}
export {default as ActualScreens} from "./AgentScreens";
export default function ActivityDesk({
  photos,
  onRefresh,
}: {
  photos: Record<string, string>;
  onRefresh: () => Promise<void>;
}) {
  const [data, setData] = useState<Snapshot>(),
    [role, setRole] = useState("all"),
    [scope, setScope] = useState("all"),
    [context, setContext] = useState("all"),
    [projectFilter,setProjectFilter] = useState("all");
  const [issue, setIssue] = useState(""),
    [limit, setLimit] = useState(30),
    [busy, setBusy] = useState(false),
    [brief, setBrief] = useState(""),
    [assign, setAssign] = useState("Cue");
  const [requestKind, setRequestKind] = useState("project");
  const attempt = useRef<{ signature: string; id: string } | undefined>(
    undefined,
  );
  useEffect(() => {
    let alive = true,
      pending = false;
    async function read() {
      if (pending || document.hidden) return;
      pending = true;
      try {
        const res = await fetch("/api/agent-activity", { cache: "no-store" });
        const value = await res.json();
        if (!res.ok) throw Error(value.error);
        if (alive) setData(value);
      } catch (error) {
        if (alive) setIssue((error as Error).message);
      } finally {
        pending = false;
      }
    }
    void read();
    const timer = setInterval(read, 5000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);
  async function control(id: string, action: string) {
    setBusy(true);
    setIssue("");
    try {
      await post("/api/projects", { id, action });
      await onRefresh();
    } catch (error) {
      setIssue((error as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const filtered =
    data?.records.filter(
      (row) =>
        (role === "all" || row.role === role) &&
        (scope === "all" || row.scope === scope) &&
        (context === "all" || row.runId === context || "direct:"+row.directSessionId===context) &&
        (projectFilter==="all" || (projectFilter==="unassigned" ? !row.project : row.project===projectFilter)),
    ) || [];
  const candidates =
    data?.agents
      .filter((agent) => !agent.assigned.length)
      .sort(
        (a, b) => (b.idleMinutes ?? Infinity) - (a.idleMinutes ?? Infinity),
      ) || [];
  return (
    <section className="activity-desk">
      <header className="activity-heading">
        <div>
          <h2>누가 보내고 있나요?</h2>
          <p>
            {data?.executor.name || "Hub 실행기 확인 중"}
            {data ? " · 프로세스 " + data.executor.pid : ""} · 사용자 요청과
            합의된 회의 순서에 따라 전달합니다.
          </p>
        </div>
        <span className="activity-pulse">
          {data?.running.length
            ? data.running.length + "건 전달·회신 확인 중"
            : "자동 발송 대기"}
        </span>
      </header>
      {issue && <p role="alert">{issue}</p>}
      {!!data?.running.length && (
        <div className="dispatch-strip">
          {data.running.map((item) => (
            <details key={item.requestId}>
              <summary>
                <b>Hub → {item.role}</b>
                <span>
                  {item.channel} · {deliveryState[item.state] || item.state}
                </span>
                <time>{stamp(item.at)}</time>
              </summary>
              <p>{item.body}</p>
              <small>연결 번호 {item.requestId}</small>
              <a href={item.runId.startsWith("bus:")?"#direct/"+item.runId.slice(4):"#kirio/"+item.runId}>프로젝트로 이동</a>
            </details>
          ))}
        </div>
      )}
      <div className="agent-activity-grid">
        {data?.agents.map((agent) => (
          <button
            key={agent.role}
            className="agent-activity"
            aria-pressed={role === agent.role}
            onClick={() => {
              setRole(role === agent.role ? "all" : agent.role);
              setLimit(30);
            }}
          >
            <img src={portrait(agent.role)} alt="" />
            <b>{agent.role}</b>
            <span>
              {agent.assigned.length
                ? "배정된 일 " + agent.assigned.length + "건"
                : "다음 업무 가능"}
            </span>
            <dl>
              <div>
                <dt>요청</dt>
                <dd>{agent.requests}</dd>
              </div>
              <div>
                <dt>실제 답변</dt>
                <dd>{agent.replies}</dd>
              </div>
              <div>
                <dt>완료 단계</dt>
                <dd>{agent.completedTasks}</dd>
              </div>
            </dl>
            <small>
              최근 답변 {stamp(agent.lastReplyAt)}
              {agent.idleMinutes !== null
                ? " · " + agent.idleMinutes + "분 경과"
                : ""}
            </small>
            <small>참고 자료 {agent.references}건 별도 보관</small>
          </button>
        ))}
      </div>
      <p className="activity-hint">
        활동량은 Hub가 수신·보관한 기록 기준입니다. 참고 자료 수신 확인은 업무
        답변 수에 포함하지 않습니다.
      </p>
      {data?.review && (
        <section className="activity-assign" aria-label="시간대별 운영 검토">
          <h3>시간대별 활동과 개선 내역</h3>
          <p className="activity-hint">최근 {data.review.days}일 · 한국 시간 · 회신 대기 기준은 이후 기록으로 검증합니다.</p>
          {data.review.inbox.length > 0 && (
            <ul className="activity-filters" aria-label="확인할 작업">
              {data.review.inbox.map(item => (
                <li key={item.stepId}>
                  <a href={`#room/${item.runId}/${item.stepId}`}>{item.role} · {item.reason}{item.minutes !== null && ` · ${item.minutes}분`}
                    {item.period && ` · ${item.period.startHour}~${item.period.startHour+6}시 기준 ${item.period.limit}분`}</a>
                </li>
              ))}
            </ul>
          )}
          {data.review.handoffs?.map(project => (
            <details key={project.runId}>
              <summary>{project.title} · {project.phase} · 선행 결과 대기 {project.blocked.length}건</summary>
              <ul>{project.blocked.map(step => (
                <li key={step.stepId}>
                  <a href={`#room/${project.runId}/${step.stepId}`}>{step.waitingOn.join(", ")} → {step.role}</a>
                </li>
              ))}</ul>
            </details>
          ))}
          {data.review.handoffReview && (
            <div aria-label="완료 회차 인계 분석">
              <h4>완료 회차 인계 분석</h4>
              {data.review.handoffReview.repeated.map(item => (
                <p className="activity-hint" key={item.role + "/" + item.source}>
                  {item.role} · {item.source} · 선행 결과 도착 뒤 90초 이상 대기한 회차 {item.rounds}건 · 최대 {item.maxWait}초
                </p>
              ))}
              {data.review.handoffReview.rounds.length === 0 && <p className="activity-hint">완료한 회차의 실제 요청과 회신을 수집 중입니다.</p>}
              {data.review.handoffReview.rounds.map(phase => (
                <details key={phase.id}>
                  <summary>{agendaNames[phase.agenda]} · {stamp(phase.at)} · 대조 {phase.observed}/{phase.assigned}건 · 관측 구간 {phase.span}초</summary>
                  <p className="activity-hint">{phase.graphVerified ? "당시 확정된 선행 작업을 기준으로 대기 시간을 계산했습니다." : "확정된 인계 순서를 확인할 수 없어, 관측된 요청·회신 시간을 표시합니다."}</p>
                  {phase.interruptions > 0 && <p className="activity-hint">일시정지·복귀 기록 {phase.interruptions}건 · 회신 시간은 기록된 전체 경과 시간입니다.</p>}
                  <table>
                    <thead><tr><th>에이전트</th><th>선행 결과</th><th>준비 후 대기</th><th>요청부터 회신</th></tr></thead>
                    <tbody>{phase.rows.map(item => (
                      <tr key={item.stepId}>
                        <td><a href={`#room/${phase.runId}/${item.stepId}`}>{item.role}</a></td>
                        <td>{phase.graphVerified ? item.parents.join(", ") || "없음" : "미확인"}</td>
                        <td>{item.wait === null ? "미확인" : item.wait + "초"}</td>
                        <td>{item.response}초</td>
                      </tr>
                    ))}</tbody>
                  </table>
                </details>
              ))}
            </div>
          )}
          {data.review.roles.map(agent => {
            const trial = agent.policy.trials?.at(-1);
            const compared = agent.periods?.filter(period=>period.p90!==null) || [];
            const rules = agent.periods?.filter(period=>period.rule || period.check) || [];
            const waiting = agent.periods?.filter(period=>period.confirmedWaiting>0) || [];
            const max = Math.max(1, ...agent.hours.map(item => item.requests + item.replies));
            return (
              <details key={agent.role}>
                <summary>{agent.role} · 검증 표본 {agent.sampleSize}건 · 대기 기준 {agent.policy.waitMinutes}분</summary>
                <div className="activity-hours" aria-label={`${agent.role}의 시간대별 요청과 회신`}>
                  {agent.hours.map(item => (
                    <div key={item.hour} title={`${item.hour}시 · 요청 ${item.requests}건 · 회신 ${item.replies}건`}>
                      <span aria-hidden="true" style={{ height: `${(item.requests + item.replies) * 100 / max}%` }} />
                      <small aria-label={`${item.hour}시 요청 ${item.requests}건 회신 ${item.replies}건`}>{item.hour}</small>
                    </div>
                  ))}
                </div>
                {agent.confirmedWaiting > 0 && <p className="activity-hint">발송이 확인된 작업 {agent.confirmedWaiting}건의 회신을 기다리는 중입니다.{agent.deferTightening && " 이 회신까지 반영한 뒤 대기 기준 단축을 다시 평가합니다."}</p>}
                {waiting.length > 0 && <p className="activity-hint">요청 시간대별 회신 대기 · {waiting.map(period=>
                  `${period.startHour}~${period.startHour+6}시 ${period.confirmedWaiting}건`).join(" · ")}</p>}
                {agent.followUp && <p className="activity-hint">적용 후 검증 · 새 업무 회신 {agent.followUp.count}/{agent.followUp.required}건</p>}
                <p className="activity-hint">{!trial ? "비교에 필요한 회신 표본을 모으는 중입니다." :
                  trial.mode === "after-activation"
                    ? `적용 후 ${trial.holdout}건 검증 · ${trial.accepted ? `${trial.candidate}분 유지` : `${trial.before}분으로 복원`}`
                    : `최근 검증 ${trial.holdout}건 · ${trial.candidate}분 후보 ${trial.accepted ? "채택" : "기존 기준 유지"}`}</p>
                {agent.p90 !== null && <p className="activity-hint">표본의 90%가 {agent.p90}분 이내에 응답했습니다.</p>}
                {compared.length > 0 && <p className="activity-hint">
                  요청 시간대별 90% 회신 시간 · {compared.map(period=>
                    `${period.startHour}~${period.startHour+6}시 ${period.p90}분(${period.count}건)`).join(" · ")}
                </p>}
                {rules.length > 0 && <ul aria-label={`${agent.role} 시간대별 대기 기준`}>
                  {rules.map(period=><li key={period.startHour}>
                    {period.startHour}~{period.startHour+6}시 · {period.rule
                      ? `${period.rule.candidate}분 ${period.rule.active ? "적용" : "후보"} · 새 업무 회신 ${period.rule.count}/${period.rule.required}건`
                      : period.check?.state === "restored" ? "공통 기준 복원" : "후보 검증 미통과"}
                  </li>)}
                </ul>}
              </details>
            );
          })}
        </section>
      )}
      <HostedLinkSettings />
      <details className="activity-assign">
        <summary>
          대기 중인 에이전트에게 업무 맡기기
          {candidates.length
            ? " · 최근 답변이 오래된 순서 " +
              candidates.map((a) => a.role).join(", ")
            : ""}
        </summary>
        <form
          onSubmit={async (event) => {
            event.preventDefault();
            if (busy || !brief.trim()) return;
            setBusy(true);
            setIssue("");
            try {
              const signature = JSON.stringify([assign, requestKind, brief]);
              if (attempt.current?.signature !== signature)
                attempt.current = { signature, id: crypto.randomUUID() };
              await post("/api/projects", {
                action: "start",
                id: attempt.current.id,
                project: "auto",
                mode: "connected",
                roles: [assign],
                contextKind: requestKind,
                brief,
              });
              setBrief("");
              attempt.current = undefined;
              await onRefresh();
            } catch (error) {
              setIssue((error as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          <label>
            담당 서비스
            <select
              value={assign}
              onChange={(event) => setAssign(event.target.value)}
            >
              {members.map((name) => (
                <option key={name}>{name}</option>
              ))}
            </select>
          </label>
          <label>
            대화 구분
            <select
              value={requestKind}
              onChange={(event) => setRequestKind(event.target.value)}
            >
              <option value="project">프로젝트 업무</option>
              <option value="personal">개인 대화</option>
            </select>
          </label>
          <label>
            요청 내용
            <textarea
              value={brief}
              maxLength={2000}
              onChange={(event) => setBrief(event.target.value)}
              required
            />
          </label>
          <button disabled={busy || !brief.trim()}>요청 보내기</button>
        </form>
      </details>
      <details className="context-list" open>
        <summary>작업 전환과 복귀</summary>
        {data?.contexts
          .filter((c) => c.state !== "complete")
          .map((c) => (
            <div key={c.id}>
              <span>
                <small>
                  {c.kind === "personal" ? "개인 1:1" : "프로젝트"} ·{" "}
                  {c.suspension
                    ? "다른 대화 종료 후 복귀"
                    : c.paused
                      ? "일시정지"
                      : c.state === "hold"
                        ? "근거 대기"
                        : "진행 중"}
                </small>
                <a href={"#room/" + c.id}>{c.title}</a>
              </span>
              <button
                disabled={busy}
                onClick={() =>
                  void control(
                    c.id,
                    c.suspension || c.paused ? "resume" : "pause",
                  )
                }
              >
                {c.suspension
                  ? "이 작업으로 복귀"
                  : c.paused
                    ? "재개"
                    : "일시정지"}
              </button>
            </div>
          ))}
        {data?.checkpoints.map((point) => (
          <details key={point.id}>
            <summary>
              {point.resumedAt ? "복귀 완료" : "저장됨"} · {stamp(point.at)} ·{" "}
              {point.title.slice(0, 65)}
            </summary>
            <p>{point.reason}</p>
            <p>
              {point.steps}개 단계와 기존 연결 번호 보관 ·{" "}
              {point.resumedAt ? "복귀 " + stamp(point.resumedAt) : "복귀 대기"}
            </p>
          </details>
        ))}
      </details>
      <div className="activity-filters">
        <label>프로젝트
          <select value={projectFilter} onChange={event=>{setProjectFilter(event.target.value);setLimit(30);}}>
            <option value="all">전체 프로젝트</option>
            <option value="unassigned">미분류</option>
            {data?.projects?.map(project=><option key={project.id} value={project.id}>{project.title}</option>)}
          </select>
        </label>
        <label>
          에이전트
          <select
            value={role}
            onChange={(event) => {
              setRole(event.target.value);
              setLimit(30);
            }}
          >
            <option value="all">전체</option>
            {members.map((name) => (
              <option key={name}>{name}</option>
            ))}
          </select>
        </label>
        <label>
          대화 구분
          <select
            value={scope}
            onChange={(event) => setScope(event.target.value)}
          >
            <option value="all">전체</option>
            <option value="project">프로젝트</option>
            <option value="personal">개인 1:1</option>
          </select>
        </label>
        <label>
          프로젝트·대화
          <select
            value={context}
            onChange={(event) => setContext(event.target.value)}
          >
            <option value="all">전체</option>
            {data?.contexts.map((c) => (
              <option key={c.id} value={c.id}>
                {c.title.slice(0, 65)}
              </option>
            ))}
            {data?.directSessions?.map(session=><option key={"direct:"+session.id} value={"direct:"+session.id}>
              직접 협업 · {session.title.slice(0,65)}
            </option>)}
          </select>
        </label>
        <span>{filtered.length}건 보관</span>
      </div>
      <div className="activity-timeline">
        {filtered.slice(0, limit).map((row) => (
          <article key={row.id} data-direction={row.direction}>
            <header>
              <b>{activityHeading(row)}</b>
              <time>{stamp(row.at)}</time>
              <span>
                {data?.notes[row.id]?.state === "saved"
                  ? "Notion 기록 확인"
                  : data?.notes[row.id]?.state === "retry"
                    ? "Notion 재시도"
                    : "Notion 기록 대기"}
              </span>
            </header>
            <small>
              {row.actor} · {row.channel} ·{" "}
              {row.scope === "personal" ? "개인 1:1" : "프로젝트"}
              {row.reference ? " · 참고 자료" : ""}
            </small>
            {row.directSessionId&&<a href={"#direct/"+row.directSessionId}>이 협업 대화 보기</a>}
            <details>
              <summary>
                {displayBody(row)
                  .split("\n")
                  .find((line) => line.trim())
                  ?.slice(0, 150) || "원문 보기"}
              </summary>
              <p>{displayBody(row)}</p>
              <details>
                <summary>원문과 연결 번호</summary>
                <pre>{row.body}</pre>
                <small>{row.jobId || row.stepId || row.id}</small>
              </details>
            </details>
          </article>
        ))}
      </div>
      {filtered.length > limit && (
        <button onClick={() => setLimit(limit + 30)}>이전 기록 더 보기</button>
      )}
    </section>
  );
}

"use client";
import { useEffect, useState } from "react";
import type { Capability } from "@/lib/broker/adapters";
import type { DeliveryState, Task, TaskState, Thread } from "@/lib/broker/protocol";
import type { StoredMessage } from "@/lib/broker/store";

type Overview = { configured: boolean; threads: Thread[]; agents: Capability[] };
type Detail = { thread: Thread; messages: StoredMessage[]; tasks: Task[];
  vote: { counts: {candidate_id:string; votes:number}[]; majority:number; winner?:string | null } };
const deliveryText: Record<DeliveryState, string> = {
  available: "수신함 대기", queued: "저장 · 전송 대기", leased: "브리지 처리 중", waiting: "제공자 확인 대기",
  received: "수신 확인", failed: "전송 실패 보관", expired: "기한 종료",
};
const workText: Record<TaskState, string> = {
  queued: "배정 대기", in_progress: "진행 중", blocked: "보류", completed: "결과 완료", failed: "실패·만료",
};
const healthText: Record<string, string> = {
  ready: "연결 확인", authenticated: "클라이언트 인증 확인", awaiting_client: "첫 호출 대기", unconfigured: "설정 필요",
  paused: "일시정지", unavailable: "연결 확인 필요", limited: "사용량 제한", unobserved: "실제 연결 확인 대기",
};

async function get<T>(suffix: string, signal: AbortSignal) {
  const response = await fetch("/api/agent-broker" + suffix, { cache: "no-store", signal });
  const data = await response.json();
  if (!response.ok) throw Error(data.error ?? "브로커 상태를 읽지 못했습니다.");
  return data as T;
}

export default function AgentBrokerPanel() {
  const [open,setOpen] = useState(false);
  const [thread,setThread] = useState("");
  const [overview,setOverview] = useState<Overview>();
  const [detail,setDetail] = useState<Detail>();
  const [issue,setIssue] = useState("");
  useEffect(() => {
    if (!open) return;
    const ctl = new AbortController();
    let busy = false;
    const update = async () => {
      if (busy || document.hidden) return;
      busy = true;
      try {
        const next = await get<Overview>("", ctl.signal);
        if (ctl.signal.aborted) return;
        setOverview(next);
        if (thread && next.configured) {
          const selected = await get<Detail>("?thread=" + encodeURIComponent(thread), ctl.signal);
          if (!ctl.signal.aborted) setDetail(selected);
        }
        if (!ctl.signal.aborted) setIssue("");
      } catch (error) { if (!ctl.signal.aborted) setIssue(error instanceof Error ? error.message : "브로커 연결 확인 필요"); }
      finally { busy = false; }
    };
    void update();
    const timer = setInterval(() => void update(), 8000);
    return () => { ctl.abort(); clearInterval(timer); };
  }, [open, thread]);

  return <details className="direct-history" onToggle={e => setOpen(e.currentTarget.open)}>
    <summary>에이전트 통신 브로커</summary>
    {open && <section className="direct-messages" aria-label="브로커 통신과 작업 상태">
      {issue && <p role="status">{issue}</p>}
      {!overview && !issue && <p role="status">브로커 연결 확인 중</p>}
      {overview && <>
        <p>{overview.configured ? "PostgreSQL 큐 연결 확인" : "PostgreSQL 큐 설정 필요"}</p>
        <ul>{overview.agents.map(a => <li key={a.id}><strong>{a.id}</strong> · {a.transport} · {healthText[a.health] ?? a.health}
          {a.detail && <> · {a.detail}</>} · 무인 실행 미검증
          <small> · {a.canAcknowledge ? "수신 확인 API" : "서비스 회신으로 수신 확인"} · {a.canReport ? "작업 상태 API" : "연결이 제공한 작업 상태"} · 파일 미지원 · {a.providerQuota === "unknown" ? "사용량 미확인" : "제공자 제한 신호만"}</small>
        </li>)}</ul>
        {!!overview.threads.length && <label>브로커 스레드 <select value={thread} onChange={e=>{setThread(e.target.value);setDetail(undefined);}}>
          <option value="">스레드 선택</option>
          {overview.threads.map(t => <option value={t.thread_id} key={t.thread_id}>{t.title}</option>)}
        </select></label>}
        <a href="/api/muse/v1/openapi.json">Muse OpenAPI 명세</a>
      </>}
      {detail && <div>
        <p>{detail.thread.title} · {detail.thread.state === "open" && Date.parse(detail.thread.expires_at)>Date.now() ? "열림" : "종료"}</p>
        {detail.vote.counts.length>0 && <p>합의 문턱 {detail.vote.majority}표 · {detail.vote.winner ? "과반 후보 확정" : "결정 대기"}</p>}
        {detail.tasks.map(t => <p key={t.task_id}><strong>{t.assignee_id}</strong> · {workText[t.status]}{t.note && " · "+t.note}</p>)}
        {detail.messages.map(({envelope:m,delivery:d}) => <article key={m.message_id} className="direct-message">
          <header><strong>{m.sender_id} → {m.recipient_id}</strong><span>{m.message_type} · {deliveryText[d.state]}</span></header>
          <p>{m.payload.text}</p><footer><span>{d.delivered_at ? "제공자 전송 증거" : d.offered_at ? "수신 경로 조회" : "브로커 저장"}</span>
            {d.received_at && <span>수신 확인 기록</span>}</footer>{d.failure && <p role="status">{d.failure}</p>}
        </article>)}
      </div>}
    </section>}
  </details>;
}

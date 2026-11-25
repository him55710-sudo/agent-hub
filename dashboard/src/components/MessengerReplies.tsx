"use client";

import { useEffect, useState } from "react";

type Role = "Poke" | "Instinct";
type Status = {
  enabled: boolean;
  state: "waiting" | "reading" | "error";
  count: number;
  checkedAt?: string;
  recent: { id: string; body: string; stamp: string }[];
};

export default function MessengerReplies({ role }: { role: Role }) {
  const [status, setStatus] = useState<Status>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const channel = role === "Poke" ? "Telegram" : "WhatsApp";

  useEffect(() => {
    const controller = new AbortController();
    async function refresh() {
      try {
        const response = await fetch("/api/messenger-replies?role=" + role, { cache: "no-store", signal: controller.signal });
        if (!response.ok) throw Error();
        const data: Status = await response.json();
        if (!controller.signal.aborted) { setStatus(data); setError(""); }
      } catch {
        if (!controller.signal.aborted) setError("자동 수신 상태를 읽지 못했습니다.");
      }
    }
    if (!busy) void refresh();
    const timer = window.setInterval(() => { if (!document.hidden && !busy) void refresh(); }, 10000);
    return () => { controller.abort(); clearInterval(timer); };
  }, [role, busy]);

  async function toggle() {
    if (!status || busy) return;
    setBusy(true);
    try {
      const response = await fetch("/api/messenger-replies", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role, enabled: !status.enabled }),
      });
      if (!response.ok) throw Error();
      setStatus(await response.json());
      setError("");
    } catch { setError("설정을 저장하지 못했습니다."); }
    finally { setBusy(false); }
  }

  const label = !status ? "불러오는 중" : !status.enabled ? "수신 꺼짐" :
    status.state === "reading" ? "대화 연결됨" : status.state === "error" ? "수신 오류 · 재시도 중" : "대화 창 대기 중";
  return (
    <section className="ops-card messenger-inbox" aria-label={channel + " 자동 수신"}>
      <div className="library-heading">
        <h2>{channel} 답장</h2>
        <button type="button" onClick={toggle} disabled={!status || busy}>{status?.enabled ? "자동 수신 끄기" : "자동 수신 켜기"}</button>
      </div>
      <p role="status">{error || label}{status && " · 저장 " + status.count + "건"}</p>
      <p className="ops-meta">{channel}에서 {role} 대화 창을 열어 두면 이 PC의 autoss가 화면에 표시된 텍스트 답장을 15초마다 확인합니다.</p>
      {status?.recent.map(reply => (
        <details key={reply.id}>
          <summary>{reply.body.length > 65 ? reply.body.slice(0, 65) + "…" : reply.body} · {reply.stamp}</summary>
          <pre>{reply.body}</pre>
          <a href={"#agent/" + role + "/records/" + reply.id}>원본 기록 보기</a>
        </details>
      ))}
    </section>
  );
}

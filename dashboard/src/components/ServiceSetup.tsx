"use client";

import { useEffect, useState } from "react";
import type { ServiceSetup as Setup, SetupRole } from "@/lib/service-setup";

const agents: SetupRole[] = ["Cue", "Pickle", "Vooy", "Dot", "Instinct", "Poke"];
const routes: Record<Setup["route"], string> = {
  android: "Android 앱", browser: "웹 대화", "cue-webhook": "웹훅 · 메일 회신", poke: "Poke API",'native-desktop':'Cue Windows 앱',
};
const states: Record<Setup["state"], string> = {
  unconfigured: "설정 필요", saved: "설정 저장됨", ready: "실제 대화 확인됨",
  paused: "전송 일시정지", attention: "연결 확인 필요", limited: "사용량 제한",
};
const start = new Intl.DateTimeFormat("ko-KR", { month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit" });

export default function ServiceSetup({ openSettings, busy }: {
  openSettings: (role: SetupRole, route?: Setup["route"]) => void;
  busy: boolean;
}) {
  const [records, setRecords] = useState<Setup[]>();
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    let loading = false;
    async function read() {
      if (loading || document.hidden) return;
      loading = true;
      try {
        const response = await fetch("/api/service-control?view=setup", {
          cache: "no-store", signal: controller.signal,
        });
        if (!response.ok) throw Error();
        const value: { agents: Setup[] } = await response.json();
        if (!controller.signal.aborted) { setRecords(value.agents); setError(false); }
      } catch {
        if (!controller.signal.aborted) setError(true);
      } finally { loading = false; }
    }
    void read();
    const timer = window.setInterval(read, 10_000);
    document.addEventListener("visibilitychange", read);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", read);
    };
  }, [attempt]);

  const receipts = records?.filter(row => row.receiptAt).length;
  return <section className="ops-card service-setup" aria-labelledby="service-setup-title">
    <header className="service-setup-head">
      <h2 id="service-setup-title">내 에이전트 연결</h2>
      <p>{records && !error ? `실제 왕복 기록 ${receipts}/6` : error ? "상태 갱신 실패" : "연결 상태 확인 중"}</p>
    </header>
    {error && <div className="service-setup-error" role="status">
      <span>Hub의 연결 상태를 읽지 못했습니다.</span>
      <button type="button" onClick={() => setAttempt(value => value + 1)}>다시 확인</button>
    </div>}
    <ul className="service-setup-list">
      {agents.map(role => {
        const record = records?.find(row => row.role === role);
        const configured = record && record.state !== "unconfigured";
        return <li key={role} className="service-setup-row">
          <div><b>{role}</b><small>{record ? routes[record.route] : undefined}</small></div>
          <div>
            <b data-state={record?.state}>{record && !error ? states[record.state] : "상태 확인 대기"}</b>
            <small>{record?.receiptAt ? <a href={"#agent/" + role + "/records"}>
              최근 실제 회신 <time dateTime={record.receiptAt}>{start.format(new Date(record.receiptAt))}</time>
            </a>
              : records && !error ? "확인된 회신 없음" : undefined}</small>
          </div>
          <div className="service-setup-actions">
            {role === "Poke" ? <a href="#agent/Poke/channels" aria-label="Poke 연결 설정">설정</a> :
              <button type="button" disabled={busy} aria-label={role + " 연결 설정"}
                onClick={() => openSettings(role, record?.route)}>설정</button>}
            {configured && <a href={"#room/" + role} aria-label={role + " 확인용 대화 열기"}>대화 열기</a>}
          </div>
        </li>;
      })}
    </ul>
  </section>;
}

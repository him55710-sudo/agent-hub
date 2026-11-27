"use client";
import { useState } from "react";

type Status = { origin?: string; lastSync?: string; issue?: string };
export default function HostedLinkSettings() {
  const [status, setStatus] = useState<Status>({});
  const [code, setCode] = useState("");
  const [message, setMessage] = useState("");
  async function load() {
    const response = await fetch("/api/hosted-link", { cache: "no-store" });
    if (response.ok) setStatus(await response.json());
  }
  async function save(disconnect = false) {
    try {
      const data = disconnect ? { action: "disconnect" } : { ...JSON.parse(code), action: "connect" };
      const response = await fetch("/api/hosted-link", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data),
      });
      const result = await response.json();
      if (!response.ok) throw Error(result.error);
      setStatus(result);
      setCode("");
      setMessage(disconnect ? "클라우드 동기화가 중지됐습니다." : "장치 연결 저장 · 다음 동기화 대기");
    } catch { setMessage("클라우드에서 복사한 장치 연결 정보를 확인하세요."); }
  }
  return <details className="activity-assign" onToggle={event => { if (event.currentTarget.open) void load().catch(() => {}); }}>
    <summary>클라우드에 활동 요약 연결</summary>
    <p className="activity-hint">시간대별 요청·회신 건수와 대기 지표를 전송합니다.</p>
    {status.origin && <p>{status.origin} · {status.lastSync ? new Date(status.lastSync).toLocaleString("ko-KR") : "첫 동기화 대기"}</p>}
    <label>장치 연결 정보
      <input type="password" value={code} onChange={event => setCode(event.target.value)} autoComplete="off" />
    </label>
    <button type="button" disabled={!code.trim()} onClick={() => void save()}>연결</button>
    {status.origin && <button type="button" onClick={() => void save(true)}>연결 중지</button>}
    <p role="status">{message || status.issue}</p>
  </details>;
}

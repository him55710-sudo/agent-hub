import { useEffect, useState } from "react";
import { activeSteps, type ProjectRun } from "@/lib/project-plan";
import type { AgentKey, TeamMail } from "@/lib/types";
import { quotaNotice } from "@/lib/discussion";
import {
  CUE_EMAIL,
  INSTINCT_EMAIL,
  TEAM_GMAIL,
  emailAddress,
} from "@/lib/team-channels";

type Notice = { label: string; detail: string; href?: string; at?: string };
type Props = {
  runs: ProjectRun[];
  connection: { detail: string; usageState?: string };
  poke?: { state: string; at: string };
  role?: AgentKey;
  mail: TeamMail[];
};
export default function UsageSignals({
  runs,
  connection,
  poke,
  role,
  mail,
}: Props) {
  const [reports, setReports] = useState<
    Record<string, { role: string; limited: boolean; at: string }>
  >({});
  const [busy, setBusy] = useState(false),
    [issue, setIssue] = useState("");
  useEffect(() => {
    let active = true;
    const load = () => {
      if (!document.hidden)
        fetch("/api/agent-availability", { cache: "no-store" })
          .then(async (r) => {
            if (!r.ok) throw Error();
            return r.json();
          })
          .then((v) => {
            if (active) {
              setReports(v.agents);
              setIssue("");
            }
          })
          .catch(() => {
            if (active) setIssue("직접 기록한 사용량 상태를 읽지 못했습니다.");
          });
    };
    load();
    const timer = setInterval(load, 30000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);
  async function report(limited: boolean) {
    setBusy(true);
    setIssue("");
    try {
      const r = await fetch("/api/agent-availability", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role, limited }),
      });
      const d = await r.json();
      if (!r.ok) throw Error(d.error);
      setReports(d.agents);
    } catch (e) {
      setIssue((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const notices: Notice[] = Object.values(reports)
    .filter((r) => r.limited && (!role || r.role === role))
    .map((r) => ({
      label: r.role,
      detail: "원래 앱에서 사용량 제한을 확인했다고 기록했습니다.",
      at: r.at,
      href: "#agent/" + r.role,
    }));
  if (connection.usageState === "limited" || connection.usageState === "near")
    notices.push({ label: "공유 Codex 실행", detail: connection.detail });
  if (
    (!role || role === "Poke") &&
    poke &&
    ["limited", "auth", "unavailable"].includes(poke.state)
  )
    notices.push({
      label: "Poke API",
      at: poke.at,
      detail:
        poke.state === "limited"
          ? "호출 한도 도달 (429)"
          : poke.state === "auth"
            ? "인증을 다시 확인하세요."
            : "마지막 요청에서 서비스 연결이 중단됐습니다.",
      href: "#agent/Poke",
    });
  for (const run of runs) {
    for (const step of activeSteps(run))
      if (step.quota && (!role || step.role === role))
        notices.push({
          label: step.role + " · " + run.title,
          detail: step.detail || "사용량 제한",
          href: "#room/" + run.id + "/" + step.id,
        });
  }
  const observed = new Set<string>();
  for (const m of [...mail].sort(
    (a, b) => Date.parse(b.at) - Date.parse(a.at),
  )) {
    const from = emailAddress(m.from);
    const shared = m.snippet
      ?.trim()
      .match(/^\[FROM:\s*(Vooy|Cue|Pickle|Instinct|Dot|Poke)\]/i);
    const agent =
      from === TEAM_GMAIL
        ? shared?.[1]
        : !m.sent && from === CUE_EMAIL
          ? "Cue"
          : !m.sent && from === INSTINCT_EMAIL
            ? "Instinct"
            : undefined;
    if (
      !agent ||
      (role && role.toLowerCase() !== agent.toLowerCase()) ||
      observed.has(agent.toLowerCase())
    )
      continue;
    observed.add(agent.toLowerCase());
    if (quotaNotice(m.snippet || ""))
      notices.push({
        label: agent,
        detail: "최근 팀 메일에서 사용량 제한을 알렸습니다.",
        href: m.threadId ? "#mail/" + m.threadId : undefined,
        at: m.at,
      });
  }
  if (!notices.length && !role && !issue) return null;
  return (
    <aside className="usage-signals" aria-label="연결과 사용량 경고">
      {role && (
        <details className="room-log">
          <summary>원래 앱의 사용량 상태</summary>
          <p>
            서비스 회신과 API 오류는 자동으로 표시됩니다. 앱에서만 보이는 제한은
            직접 기록할 수 있습니다.
          </p>
          <button
            className="all-roles"
            disabled={busy}
            onClick={() => void report(!reports[role]?.limited)}
          >
            {reports[role]?.limited ? "사용 재개 기록" : "사용량 제한 기록"}
          </button>
        </details>
      )}
      {issue && <p role="status">{issue}</p>}
      {notices.map((n, i) => (
        <div key={i} role="status">
          <b>⚠ {n.label}</b>
          <span>{n.detail}</span>
          {n.at && (
            <small>
              {new Date(n.at).toLocaleString("ko-KR", {
                timeZone: "Asia/Seoul",
              })}
            </small>
          )}
          {n.href && <a href={n.href}>기록 보기 →</a>}
        </div>
      ))}
    </aside>
  );
}

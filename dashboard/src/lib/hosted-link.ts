import { join } from "node:path";
import { readLocalJson } from "./local-json";
import { writeTeamJson } from "./team-feed";
import { decodeHostedSnapshot } from "./hosted-snapshot";
import type { operationsReview } from "./operations-review";

const file = "hosted-link.json";
type Link = { origin?: string; token?: string; lastSync?: string; issue?: string };
const read = (dir: string) => readLocalJson<Link>(join(dir, file), {});
const pending = new Set<string>();
const retry = new Map<string, number>();

export function hostedLinkStatus(dir: string) {
  const { origin, lastSync, issue } = read(dir);
  return { origin, lastSync, issue };
}

export function changeHostedLink(dir: string, input: unknown) {
  const value = input as { action?: string; origin?: unknown; token?: unknown } | null;
  if (value?.action === "disconnect") {
    writeTeamJson(dir, file, {});
    retry.delete(dir);
    return hostedLinkStatus(dir);
  }
  if (value?.action !== "connect" || typeof value.origin !== "string" || typeof value.token !== "string")
    throw new Error("로그인한 클라우드에서 발급한 연결 정보를 입력하세요.");
  const url = new URL(value.origin);
  if (url.protocol !== "https:" || !/^[a-z0-9-]+\.vercel\.app$/.test(url.hostname) ||
      url.username || url.password || url.port || url.pathname !== "/" || url.search || url.hash ||
      !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(value.token.trim()) || value.token.length > 2048)
    throw new Error("Vercel 서비스 주소와 장치 연결 코드를 확인하세요.");
  writeTeamJson(dir, file, { origin: url.origin, token: value.token.trim() });
  retry.delete(dir);
  return hostedLinkStatus(dir);
}

export async function syncHostedSnapshot(dir: string, report: ReturnType<typeof operationsReview>) {
  const link = read(dir);
  if (!link.origin || !link.token || pending.has(dir) ||
      (retry.get(dir) || 0) > Date.now() || Date.now() - Date.parse(link.lastSync || "") < 61 * 60_000) return;
  const snapshot = decodeHostedSnapshot({
    schema: 1, at: new Date().toISOString(),
    roles: report.roles.map(agent => ({
      role: agent.role, hourly: agent.hours, samples: agent.sampleSize, waitMinutes: agent.policy.waitMinutes,
      needsAttention: report.inbox.filter(item => item.role === agent.role).length,
      openReplies: {count:agent.confirmedWaiting,deferTightening:agent.deferTightening},
      periods:agent.periods.map(period=>({startHour:period.startHour,count:period.count,p90:period.p90,
        waitMinutes:period.rule?.active ? period.rule.candidate : null,confirmedWaiting:period.confirmedWaiting})),
    })),
  });
  if (!snapshot) return;
  pending.add(dir);
  let error: string | undefined;
  try {
    const response = await fetch(new URL("/api/hosted/push", link.origin), {
      method: "POST", headers: { Authorization: "Bearer " + link.token, "Content-Type": "application/json" },
      body: JSON.stringify(snapshot), redirect: "error", signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) error = response.status === 401
      ? "클라우드에서 새 장치 연결 코드를 발급하세요." : "클라우드가 활동 요약을 받지 못했습니다.";
  } catch { error = "클라우드 연결을 확인하고 다시 시도합니다."; }
  try {
    const current = read(dir);
    if (current.token !== link.token || current.origin !== link.origin) return;
    if (error) {
      retry.set(dir, Date.now() + 30 * 60_000);
      writeTeamJson(dir, file, { ...link, issue: error });
    } else {
      writeTeamJson(dir, file, { ...link, lastSync: snapshot.at, issue: undefined });
    }
  } finally { pending.delete(dir); }
}

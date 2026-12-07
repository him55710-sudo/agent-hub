import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { randomUUID } from "node:crypto";
import { protectKey } from "./poke-key";
import { writeTeamJson } from "./team-feed";
import { CUE_EMAIL, TEAM_GMAIL, emailAddress } from "./team-channels";
import { callConnectedApp } from "./codex-apps";
import { gmailBody, type GmailPart } from "./gmail-body";
import { completedPacket, activeSteps } from "./project-plan";
import { readRuns } from "./project-store";
import { quotaRetryAt } from "./continuity";

type Secrets = { url: string; headerName: string; headerValue: string };
type Config = { id: string; protectedConfig: string; useWebhook: boolean; paused: boolean; replyFrom: string; createdAt: string };
export type CueReply = { requestId: string; messageId: string; threadId: string; from: string; to: string; subject: string; body: string; at: string };
export type CueWebhookJob = {
  id: string; connectionId: string; body: string; at: string;
  origin: { runId: string; stepId: string; title: string; project: string };
  verification?: true;
  state: "queued" | "sending" | "accepted" | "uncertain" | "attention" | "reply";
  replyFrom: string; sentAt?: string; acceptedAt?: string; responseStatus?: number;
  detail?: string; nextCheck?: number; retryAt?: number; incoming?: CueReply; reply?: CueReply;
};
const file = "cue-webhook-jobs.json";
const verificationResult = /^CUE-WEBHOOK-CHECK 28[\t ]*$/m;
const verificationTimeout = 10 * 60_000;
function read<T>(path: string, fallback: T): T {
  try { return JSON.parse(readFileSync(path, "utf8")); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return fallback; throw error; }
}
const configFile = (dir: string) => join(dirname(dir), "connections", "cue-webhook.json");
export const cueWebhookConfig = (dir: string) => read<Config | undefined>(configFile(dir), undefined);
export const cueWebhookJobs = (dir: string) => read<CueWebhookJob[]>(join(dir, file), []);
function verifiedAt(jobs: CueWebhookJob[], connectionId?: string) {
  return jobs.findLast(job => job.connectionId === connectionId && job.state === "reply")?.reply?.at;
}
export function cueWebhookPreferred(dir: string) {
  const config = cueWebhookConfig(dir);
  return !!config?.protectedConfig && config.useWebhook && !!verifiedAt(cueWebhookJobs(dir), config.id);
}
export function validateCueWebhook(value: Secrets) {
  const target = new URL(value.url);
  if (target.protocol !== "https:" || target.username || target.password || target.hash || (target.port && target.port !== "443") || !(target.hostname === "cue.im" || target.hostname.endsWith(".cue.im") || target.hostname === "api.manus.im")) throw Error("Cue의 공식 HTTPS 웹훅 주소를 입력하세요.");
  if (!/^(?:Authorization|X-[A-Za-z0-9-]{1,80})$/i.test(value.headerName) || typeof value.headerValue !== "string" || !/^[\x21-\x7e][\x20-\x7e]{10,4094}[\x21-\x7e]$/.test(value.headerValue)) throw Error("Cue 트리거의 인증 헤더 이름과 값을 확인하세요.");
  return { ...value, url: target.href };
}
export async function saveCueWebhook(dir: string, value: Secrets, replyFrom = CUE_EMAIL) {
  if (![CUE_EMAIL, TEAM_GMAIL].includes(replyFrom)) throw Error("확인된 Cue 발신 계정을 선택하세요.");
  const secrets = validateCueWebhook(value);
  const config: Config = { id: randomUUID(), protectedConfig: await protectKey(JSON.stringify(secrets), "Protect", "Cue"), useWebhook: false, paused: false, replyFrom, createdAt: new Date().toISOString() };
  writeTeamJson(dirname(configFile(dir)), "cue-webhook.json", config);
  return cueWebhookStatus(dir);
}
export function controlCueWebhook(dir: string, action: "pause" | "resume" | "android" | "select") {
  const config = cueWebhookConfig(dir); if (!config) throw Error("Cue 웹훅을 먼저 연결하세요.");
  if (action === "select" && !verifiedAt(cueWebhookJobs(dir), config.id)) throw Error("같은 연결에서 실제 결과 메일을 먼저 확인하세요.");
  if (action === "pause" || action === "resume") config.paused = action === "pause";
  else { config.useWebhook = action === "select"; if (config.useWebhook) config.paused = false; }
  writeTeamJson(dirname(configFile(dir)), "cue-webhook.json", config);
}
export function cueWebhookStatus(dir: string) {
  const config = cueWebhookConfig(dir), jobs = cueWebhookJobs(dir);
  const observation = read<{ checkedAt?: unknown; authentication?: unknown; emailDelivery?: unknown } | undefined>(join(dir,"cue-webhook-capabilities.json"),undefined);
  // Publish capability flags only; provider metadata can contain secret URLs and headers.
  const capability = observation && typeof observation.checkedAt === "string" && Number.isFinite(Date.parse(observation.checkedAt)) && observation.authentication === "not-exposed" && observation.emailDelivery === "interactive-confirmation"
    ? { checkedAt: observation.checkedAt, authentication: "not-exposed" as const, emailDelivery: "interactive-confirmation" as const } : undefined;
  const check = jobs.findLast(job => job.connectionId === config?.id && job.verification);
  const verification = check && { id: check.id, state: check.state, detail: check.detail, responseStatus: check.responseStatus, threadId: check.reply?.threadId };
  return { configured: !!config?.protectedConfig, selected: !!config?.useWebhook, paused: !!config?.paused, agent: "Lago · 실제 Cue", replyFrom: config?.replyFrom, recipient: TEAM_GMAIL, capability, verifiedAt: verifiedAt(jobs, config?.id), verification, jobs: jobs.slice(-40).reverse() };
}
function patch(dir: string, id: string, change: Partial<CueWebhookJob>) {
  const jobs = cueWebhookJobs(dir), job = jobs.find(j => j.id === id);
  if (!job) throw Error("Cue 웹훅 요청을 찾지 못했습니다.");
  if (job.state !== "reply") { Object.assign(job, change); writeTeamJson(dir, file, jobs); }
  return job;
}
export function queueCueWebhook(dir: string, id: string, body: string, origin: CueWebhookJob["origin"]) {
  if (!/^[a-f0-9-]{36}$/.test(id) || !body.trim() || body.length > 50000) throw Error("Cue 요청 번호와 본문을 확인하세요.");
  const jobs = cueWebhookJobs(dir), prior = jobs.find(j => j.id === id);
  if (prior) { if (prior.body !== body || JSON.stringify(prior.origin) !== JSON.stringify(origin)) throw Error("다른 Cue 요청에 사용된 번호입니다."); return prior; }
  const config = cueWebhookConfig(dir); if (!config?.protectedConfig || !config.useWebhook) throw Error("Cue 웹훅 연결을 먼저 확인하세요.");
  const job: CueWebhookJob = { id, body, origin, at: new Date().toISOString(), connectionId: config.id, replyFrom: config.replyFrom, state: "queued", detail: "실제 Cue 웹훅 전달 대기" };
  writeTeamJson(dir, file, [...jobs, job]); return job;
}

export function queueCueWebhookVerification(dir: string, id: string) {
  if (!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id)) throw Error("검증 요청 번호를 확인하세요.");
  const config = cueWebhookConfig(dir);
  if (!config?.protectedConfig || config.paused || !TEAM_GMAIL || !config.replyFrom) throw Error("전송 가능한 Cue 웹훅과 결과 메일 주소를 먼저 연결하세요.");
  const jobs = cueWebhookJobs(dir);
  const prior = jobs.find(job => job.id === id);
  if (prior) {
    if (!prior.verification || prior.connectionId !== config.id) throw Error("다른 Cue 요청에 사용한 번호입니다.");
    return prior;
  }
  const pending = jobs.find(job => job.verification && job.connectionId === config.id && ["queued", "sending", "accepted", "uncertain"].includes(job.state));
  if (pending) return pending;
  const body = `AUTOSS 연결 확인 1건입니다. 11+17을 계산하고 ${TEAM_GMAIL}로 결과 메일 한 통만 보내세요. 발신 계정은 ${config.replyFrom}입니다. 메일 외 다른 도구나 에이전트에 요청하지 마세요. Cue가 발송 확인을 요구하면 화면에 표시하고 발송 완료로 보고하지 마세요. 인증 헤더·주소 등 웹훅 비밀값을 회신에 넣지 마세요. 아래 본문의 <숫자>를 계산 결과로 바꾸세요. 숫자에 괄호나 따옴표를 붙이지 마세요.\n\n제목 [AUTOSS-CUE] ${id}\n본문\n[FROM:Cue]\nAH-DONE ${id} Cue\nrequest_id: ${id}\nCUE-WEBHOOK-CHECK <숫자>\nAH-END`;
  const job: CueWebhookJob = { id, connectionId: config.id, at: new Date().toISOString(), body, verification: true,
    origin: { runId: "cue-webhook-verification", stepId: id, title: "Cue 웹훅 연결 확인", project: "cue-webhook-verification" },
    replyFrom: config.replyFrom, state: "queued", detail: "검증용 Cue 웹훅 1건 대기" };
  writeTeamJson(dir, file, [...jobs, job]);
  return job;
}
export function cueMaySend(dir: string, job: CueWebhookJob) {
  const config = cueWebhookConfig(dir);
  if (!config?.protectedConfig || config.paused || config.id !== job.connectionId) return false;
  if (job.verification) return true;
  if (!config.useWebhook) return false;
  const run = readRuns(dir).find(r => r.id === job.origin.runId);
  return !!run && run.mode === "connected" && !run.paused && activeSteps(run).some(s => s.id === job.origin.stepId && s.role === "Cue" && s.transport === "cue-webhook" && s.status !== "attention");
}
export function cueIncomingMatches(job: Pick<CueWebhookJob, "id" | "state" | "sentAt" | "replyFrom">, value: CueReply) {
  if (!["sending", "accepted", "uncertain"].includes(job.state) || !job.sentAt || value.requestId !== job.id || emailAddress(value.from) !== job.replyFrom || !value.to.split(",").some(to => emailAddress(to) === TEAM_GMAIL) || !value.subject.includes("[AUTOSS-CUE]") || !value.subject.includes(job.id) || !value.messageId || !value.threadId || !Number.isFinite(Date.parse(value.at)) || Date.parse(value.at) < Date.parse(job.sentAt) || !new RegExp(`\\brequest_id\\s*:\\s*${job.id}\\b`).test(value.body)) return;
  return true;
}
export function cueNeedsAnswer(job: Pick<CueWebhookJob,"origin">, body: string) {
  const id = job.origin.stepId.replace(/[.*+?^${}()|[\]\\]/g,"\\$&");
  return new RegExp(`^AUTOSS-ASK\\s*\\|\\s*${id}-\\d+\\s*\\|`,"m").test(body);
}
export function correlatedCueReply(job: Pick<CueWebhookJob, "id" | "state" | "sentAt" | "replyFrom">, value: CueReply) {
  if (!cueIncomingMatches(job,value) || /^AUTOSS-ASK\s*\|/m.test(value.body)) return;
  return completedPacket(value.body,job.id,"Cue",true);
}
export async function sendCueWebhook(dir: string, id: string, request: typeof fetch = fetch, unlock: typeof protectKey = protectKey) {
  const job = cueWebhookJobs(dir).find(j => j.id === id);
  if (!job || job.state !== "queued" || !cueMaySend(dir, job)) return;
  const config = cueWebhookConfig(dir)!;
  let secrets: Secrets;
  try { secrets = validateCueWebhook(JSON.parse(await unlock(config.protectedConfig, "Unprotect", "Cue"))); }
  catch { patch(dir, id, { state: "attention", detail: "Windows에 보관한 Cue 연결을 읽지 못했습니다. 연결 설정을 확인하세요." }); return; }
  if (!cueMaySend(dir, job) || cueWebhookJobs(dir).find(j => j.id === id)?.state !== "queued") return;
  // Persist before the network boundary. A restarted/ambiguous send is observed, never repeated.
  patch(dir, id, { state: "sending", sentAt: new Date().toISOString(), detail: "Cue 웹훅에 전달 중 · 접수와 완료는 별도입니다." });
  try {
    const response = await request(secrets.url, { method: "POST", headers: { "Content-Type": "application/json", [secrets.headerName]: secrets.headerValue }, body: JSON.stringify({ request_id: job.id, project_id: job.origin.project, message: job.body }), redirect: "error", signal: AbortSignal.timeout(15000) });
    // Do not retain provider response bodies: they may contain private trigger URLs.
    await response.body?.cancel();
    patch(dir, id, { responseStatus: response.status,
      ...(response.status === 429 ? {retryAt: quotaRetryAt(response.headers.get("retry-after"))} : {}),
      ...(response.ok ? { state: "accepted" as const, acceptedAt: new Date().toISOString(), detail: "Cue 웹훅 접수 확인 · 같은 요청 번호의 실제 결과 메일 대기" } : response.status >= 400 && response.status < 500 ? { state: "attention" as const, detail: response.status === 429 ? "Cue 사용량 제한 · 새 요청을 보내지 않고 한도 복구를 기다립니다." : "Cue에서 요청을 거부했습니다. 인증·트리거 설정을 확인하세요." } : { state: "uncertain" as const, detail: "Cue 접수 여부 미확인 · 자동 재전송 없이 실제 회신부터 확인합니다." }) });
  } catch { patch(dir, id, { state: "uncertain", detail: "Cue 접수 여부 미확인 · 자동 재전송 없이 실제 회신부터 확인합니다." }); }
}
export async function receiveCueWebhook(dir: string, id: string, call = callConnectedApp) {
  const job = cueWebhookJobs(dir).find(j => j.id === id);
  if (!job || !["sending", "accepted", "uncertain"].includes(job.state) || (job.nextCheck || 0) > Date.now()) return;
  if (job.verification && job.sentAt && Date.now() - Date.parse(job.sentAt) >= verificationTimeout) {
    patch(dir, id, { state: "attention", detail: "10분 안에 검증용 결과 메일을 확인하지 못했습니다. Cue의 발송 확인 여부를 살펴보세요." });
    return;
  }
  patch(dir, id, { nextCheck: Date.now() + 15000 });
  try {
    const found = await call<{ emails: { id: string; thread_id: string }[] }>("gmail.search_emails", { query: `from:${job.replyFrom} to:${TEAM_GMAIL} subject:"[AUTOSS-CUE]" subject:${job.id}`, max_results: 8 });
    for (const threadId of [...new Set(found.emails.map(m => m.thread_id))]) {
      const thread = await call<{ messages: { id: string; internal_date: string; payload: GmailPart }[] }>("gmail.read_email_thread", { thread_id: threadId, max_messages: 20 });
      for (const mail of thread.messages) {
        const h = (name: string) => mail.payload.headers?.find(v => v.name.toLowerCase() === name)?.value || "";
        const body = gmailBody(mail.payload); if (!body || body.length > 50000) continue;
        const date = Number(mail.internal_date) || Date.parse(mail.internal_date); if (!Number.isFinite(date)) continue;
        const incoming: CueReply = { requestId: job.id, messageId: mail.id, threadId, from: h("from"), to: h("to"), subject: h("subject"), body, at: new Date(date).toISOString() };
        const result = correlatedCueReply(job, incoming);
        if (result && (!job.verification || verificationResult.test(result))) { patch(dir, id, { state: "reply", incoming, reply: incoming, detail: "실제 Cue 설정의 발신 계정·요청 번호·완료 회신 확인" }); return; }
        if (cueIncomingMatches(job,incoming) && /^\[FROM:Cue\]/i.test(body)) {
          if (cueNeedsAnswer(job,body)) {patch(dir,id,{state:"attention",incoming,detail:"실제 Cue의 확인 질문 · 프로젝트에서 설명을 보내 주세요."});return;}
          patch(dir,id,{incoming,detail:"실제 Cue 중간 회신 확인 · 완료 회신 대기"});
        }
      }
    }
  } catch { patch(dir, id, { detail: "Cue 결과 메일 확인 연결 대기 · 요청은 다시 보내지 않습니다.", nextCheck: Date.now() + 60000 }); }
}
const host = globalThis as typeof globalThis & { cueWebhookWorkers?: Map<string, { busy: boolean; timer: NodeJS.Timeout }> };
export function startCueWebhookBridge(dir: string) {
  const workers = host.cueWebhookWorkers ??= new Map(); if (workers.has(dir)) return;
  const state = { busy: false, timer: undefined as unknown as NodeJS.Timeout };
  async function tick() {
    if (state.busy) return; state.busy = true;
    try {
      const jobs = cueWebhookJobs(dir);
      const queued = jobs.find(j => j.state === "queued" && cueMaySend(dir, j));
      if (queued) await sendCueWebhook(dir, queued.id);
      for (const job of cueWebhookJobs(dir).filter(j => ["sending", "accepted", "uncertain"].includes(j.state) && (j.nextCheck || 0) <= Date.now())) await receiveCueWebhook(dir, job.id);
    } finally { state.busy = false; }
  }
  state.timer = setInterval(() => void tick().catch(() => {}), 4000); state.timer.unref(); workers.set(dir, state); void tick().catch(() => {});
}

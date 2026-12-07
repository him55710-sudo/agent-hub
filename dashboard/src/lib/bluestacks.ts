import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { androidApps, visibleConversation, type AndroidRole } from "./android-conversations";
import type { AgentQuestion } from "./agent-questions";
import { writeTeamJson } from "./team-feed";
import { androidBusy, androidDeviceConfig, androidJobs, observeAndroidReplies, readCurrentAndroidScreen, readBoundAndroidConversation, verifyJobDevice, type AndroidJob } from "./android-bridge";
import { syncAndroidNotes } from "./android-notion";
import { managedAndroidReady } from "./android-runtime";
import { cueDesktopEnabled } from "./cue-desktop";
import { retryDelay } from "./background-probe";

type Snapshot = {
  id: string; role: AndroidRole; title: string; body: string; at: string; questions: string[];
};
type Settings = { enabled: boolean };
type Monitor = { detail: string; busy: boolean; timer?: NodeJS.Timeout; revision: number; lastSeen?: string; nextRole?: number; nextPollAt?: number; failures?: number };
const pollInterval = 30_000;
const hash = (value: string) => createHash("sha256").update(value).digest("hex").slice(0,32);
const filename = "bluestacks-conversations.json";
function localJson<T>(dir: string, name: string, fallback: T): T {
  try { return JSON.parse(readFileSync(join(dir,name), "utf8")); }
  catch (e) { if ((e as NodeJS.ErrnoException).code === "ENOENT") return fallback; throw e; }
}
const registry = globalThis as typeof globalThis & { autossAndroidMonitors?: Map<string, Monitor> };
function monitor(dir: string) {
  const entries = registry.autossAndroidMonitors ??= new Map();
  if (!entries.has(dir)) entries.set(dir, { detail: "연결 대기", busy: false, revision: 0 });
  return entries.get(dir)!;
}
const settings = (dir: string) => localJson<Settings>(dir, "bluestacks-sync.json", { enabled: false });
export const androidSyncEnabled = (dir: string) => settings(dir).enabled;
export const androidRecords = (dir: string) => localJson<Snapshot[]>(dir, filename, []);

export function recoverRecordedCueReply(dir: string, job: AndroidJob): AndroidJob {
  const stepId = job.origin?.stepId;
  const uuid = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
  const sentAt = Date.parse(job.at);
  if (job.role !== "Cue" || job.state !== "submitted" || job.wireFormat !== "readable" ||
      !stepId || !uuid.test(stepId) || !uuid.test(job.id) || !Number.isFinite(sentAt)) return job;
  try { verifyJobDevice(job, androidDeviceConfig(dir, "Cue")); }
  catch { return job; }

  const header = "AH-DONE " + stepId + " Cue";
  const nonce = "request_id: " + job.id;
  const normalized = (text: string) => text.replace(/\s+/g, " ").trim();
  const jobs = androidJobs(dir);
  const index = jobs.findIndex(item => item.id === job.id && item.role === job.role &&
    item.origin?.runId === job.origin?.runId && item.origin?.stepId === stepId);
  if (index < 0 || jobs[index].state !== "submitted") return jobs[index] ?? job;
  const outgoing = jobs.filter(item => item.role === "Cue").flatMap(item => [item.wireText, item.body])
    .filter(Boolean).map(normalized);
  let observations: Snapshot[];
  try { observations = androidRecords(dir); }
  catch { return job; }
  if (!Array.isArray(observations)) return job;
  const matches = new Map<string, { body: string; at: string }>();
  for (const observation of observations) {
    if (observation?.role !== "Cue" || typeof observation.body !== "string" ||
        !(Date.parse(observation.at) >= sentAt) || !observation.body.includes(header)) continue;
    const lines = observation.body.split(/\r?\n/);
    let start = -1;
    for (const [i, line] of lines.entries()) {
      const marker = line.trim();
      if (/^AH-DONE\b/.test(marker)) start = marker === header ? i : -1;
      if (marker !== "AH-END" || start < 0) continue;
      const body = lines.slice(start, i + 1).join("\n").trim();
      const content = lines.slice(start + 1, i).map(value => value.trim()).filter(Boolean);
      const ids = content.filter(value => /^request_id\s*:/i.test(value));
      start = -1;
      if (content.length < 2 || ids.length !== 1 || ids[0] !== nonce ||
          /Agent Hub owner request|AUTOSS Hub가 Cue에게 전달하는 요청입니다\./.test(body)) continue;
      const key = normalized(body);
      if (!outgoing.some(text => text.includes(key))) matches.set(key, { body, at: observation.at });
    }
  }
  if (matches.size !== 1) return job;
  const receipt = matches.values().next().value!;
  const updated: AndroidJob = { ...jobs[index], state: "reply", reply: receipt.body, replyAt: receipt.at,
    detail: "보존된 Cue 실제 대화에서 같은 요청 번호의 완료 답변 확인" };
  jobs[index] = updated;
  writeTeamJson(dir, "android-jobs.json", jobs);
  return updated;
}

export function androidQuestions(records: Snapshot[]): AgentQuestion[] {
  const found = new Map<string, AgentQuestion>();
  for (const row of records) for (const question of row.questions) {
    const id = hash(JSON.stringify(["android-question",row.role,row.title,question]));
    if (!found.has(id)) found.set(id, {id, role: row.role, source: "BlueStacks", question,
      at: row.at, topic: row.title, url: "#agent/" + row.role + "/records/" + row.id});
  }
  return [...found.values()];
}
export function recordAndroidScreen(dir: string, role: AndroidRole, xml: string) {
  const result = visibleConversation(xml, role);
  if (!result) return false;
  const id = hash(JSON.stringify([role,result.title,result.body]));
  const records = androidRecords(dir);
  if (!records.some(r => r.id === id))
    writeTeamJson(dir, filename, [...records, { ...result, id, role, at: new Date().toISOString() }]);
  return true;
}
async function inspect(dir: string, m: Monitor, revision: number) {
  const windowsCue = cueDesktopEnabled(dir);
  const roles = (Object.keys(androidApps) as AndroidRole[]).filter(role => role !== "Cue" || !windowsCue);
  const order=roles.map((_,index)=>roles[((m.nextRole??0)+index)%roles.length]);
  const roleToRead=order.find(role=>!androidBusy(dir,role));
  if (!roleToRead) return m.detail;
  m.nextRole=roles.indexOf(roleToRead)+1;
  const target=androidDeviceConfig(dir,roleToRead);
  if (!managedAndroidReady(target.serial, target.runtime ?? "app-player"))
    return "VM의 Android 부팅과 로컬 ADB 연결을 기다리는 중";
  const packages=roles.filter(role=>{
    const config=androidDeviceConfig(dir,role);
    return config.serial===target.serial && config.runtime===target.runtime;
  }).map(role=>androidApps[role]);
  const bound = await readBoundAndroidConversation(dir,roleToRead);
  const screen = bound || (androidBusy(dir,roleToRead) ? undefined : await readCurrentAndroidScreen(dir, packages,roleToRead));
  if (!screen || m.revision !== revision) return "Cue · Pickle · Vooy의 열린 대화 화면 수신 대기";
  const role = (Object.keys(androidApps) as AndroidRole[]).find(r => androidApps[r] === screen.packageName)!;
  try { observeAndroidReplies(dir, role, screen.nodes,screen.target); } catch { /* Non-chat screens are not receipts. */ }
  if (!recordAndroidScreen(dir, role, screen.xml)) return role + " 대화 화면 대기";
  m.lastSeen = new Date().toISOString();
  return role + " 실제 대화 자동 수신";
}
async function poll(dir: string) {
  const m = monitor(dir);
  if (m.busy || (m.nextPollAt ?? 0) > Date.now() || !androidSyncEnabled(dir)) return;
  m.busy = true;
  const rev = m.revision;
  try {
    const detail = await inspect(dir,m,rev);
    if (rev === m.revision) { m.detail = detail; m.failures = 0; }
  } catch {
    if (rev === m.revision) {
      m.failures = Math.min((m.failures ?? 0)+1,10);
      m.detail = "에뮬레이터 응답 지연 · 잠시 쉬었다가 자동으로 다시 확인합니다.";
    }
  } finally {
    m.busy = false;
    // Leave a full scheduling window after a potentially slow idle snapshot.
    m.nextPollAt = Date.now() + retryDelay(m.failures ?? 0,pollInterval);
  }
  void syncAndroidNotes(dir).catch(() => {});
}
export function startAndroidSync(dir: string) {
  const m = monitor(dir);
  if (m.timer || (process.platform !== "win32" && !process.env.AGENT_HUB_ADB_PATH)) return;
  const tick = () => { void poll(dir).catch(() => { m.detail = "동기화 설정을 읽지 못했습니다."; }); };
  m.timer = setInterval(tick, 3000);
  m.timer.unref();
  tick();
}
export function setAndroidSync(dir: string, enabled: boolean) {
  writeTeamJson(dir, "bluestacks-sync.json", { enabled });
  const m = monitor(dir);
  m.revision++;
  m.nextPollAt = 0;
  m.failures = 0;
  m.detail = enabled ? "연결 확인 중" : "일시정지";
  startAndroidSync(dir);
  if (enabled) void poll(dir).catch(() => {});
}
export function androidStatus(dir: string, records: Snapshot[]) {
  const m = monitor(dir);
  return { enabled: settings(dir).enabled, detail: m.detail, lastSeen: m.lastSeen, records: records.length,
    failures:m.failures ?? 0, nextCheckAt:m.nextPollAt ? new Date(m.nextPollAt).toISOString() : undefined };
}

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { androidApps, visibleConversation, type AndroidRole } from "./android-conversations";
import type { AgentQuestion } from "./agent-questions";
import { writeTeamJson } from "./team-feed";
import { androidBusy, androidDeviceConfig, observeAndroidReplies, readCurrentAndroidScreen,readBoundAndroidConversation } from "./android-bridge";
import { syncAndroidNotes } from "./android-notion";

type Snapshot = {
  id: string; role: AndroidRole; title: string; body: string; at: string; questions: string[];
};
type Settings = { enabled: boolean };
type Monitor = { detail: string; busy: boolean; timer?: NodeJS.Timeout; revision: number; lastSeen?: string; nextRole?: number; nextPollAt?: number };
const pollInterval = 15_000;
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
  const roles=Object.keys(androidApps) as AndroidRole[];
  const order=roles.map((_,index)=>roles[((m.nextRole??0)+index)%roles.length]);
  const roleToRead=order.find(role=>!androidBusy(dir,role));
  if (!roleToRead) return m.detail;
  m.nextRole=roles.indexOf(roleToRead)+1;
  const target=androidDeviceConfig(dir,roleToRead);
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
  if (m.busy || (m.nextPollAt ?? 0) > Date.now() || !settings(dir).enabled) return;
  m.busy = true;
  const rev = m.revision;
  try {
    const detail = await inspect(dir,m,rev);
    if (rev === m.revision) m.detail = detail;
  } catch {
    if (rev === m.revision) m.detail = "에뮬레이터 응답 대기 · 자동 재시도 중";
  } finally {
    m.busy = false;
    // Leave a full scheduling window after a potentially slow idle snapshot.
    m.nextPollAt = Date.now() + pollInterval;
  }
  void syncAndroidNotes(dir).catch(() => {});
}
export function startAndroidSync(dir: string) {
  const m = monitor(dir);
  if (process.platform !== "win32" || m.timer) return;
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
  m.detail = enabled ? "연결 확인 중" : "일시정지";
  startAndroidSync(dir);
  if (enabled) void poll(dir).catch(() => {});
}
export function androidStatus(dir: string, records: Snapshot[]) {
  const m = monitor(dir);
  return { enabled: settings(dir).enabled, detail: m.detail, lastSeen: m.lastSeen, records: records.length };
}

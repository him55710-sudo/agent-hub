import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { androidApps, visibleConversation, type AndroidRole } from "./android-conversations";
import type { AgentQuestion } from "./agent-questions";
import { writeTeamJson } from "./team-feed";

type Snapshot = {
  id: string; role: AndroidRole; title: string; body: string; at: string; questions: string[];
};
type Settings = { enabled: boolean };
type Monitor = { detail: string; busy: boolean; timer?: NodeJS.Timeout; revision: number; lastSeen?: string };
const execute = promisify(execFile);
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
  const adb = join(process.env.ProgramFiles || "C:\\Program Files", "BlueStacks_nxt", "HD-Adb.exe");
  const config = join(process.env.ProgramData || "C:\\ProgramData", "BlueStacks_nxt", "bluestacks.conf");
  if (!existsSync(adb) || !existsSync(config)) return "BlueStacks 설치 대기";
  const conf = readFileSync(config, "utf8");
  if (!/^bst\.enable_adb_access="1"\s*$/m.test(conf)) return "BlueStacks 설정 → 고급에서 Android 디버그 브리지를 켜 주세요.";
  const ports = Array.from(conf.matchAll(/^bst\.instance\.([\w-]+)\.adb_port="(\d+)"\s*$/gm))
    .sort((a,b) => Number(b[1] === "Tiramisu64") - Number(a[1] === "Tiramisu64"))
    .map(m => Number(m[2])).filter(n => n > 0 && n <= 65535);
  const run = async (...args: string[]) => (await execute(adb, args, {
    timeout: 15000, maxBuffer: 4*1024*1024, windowsHide: true, encoding: "utf8",
  })).stdout;
  let connected = false;
  const scanned: string[] = [];
  for (const port of new Set(ports)) {
    if (m.revision !== revision) break;
    const serial = "127.0.0.1:" + port;
    if (!/connected to/i.test(await run("connect",serial))) continue;
    const device = (...args: string[]) => run("-s",serial,...args);
    const focusedRole = async () => {
      const dump = await device("shell","dumpsys window | grep -m 1 mCurrentFocus");
      const pkg = dump.match(/mCurrentFocus=Window\{[^}\r\n]*?\s([\w.]+)\//)?.[1];
      return (Object.keys(androidApps) as AndroidRole[]).find(role => androidApps[role] === pkg);
    };
    const role = await focusedRole();
    connected = true;
    if (!role) continue;
    const remote = "/data/local/tmp/autoss-" + randomUUID() + ".xml";
    try {
      await device("shell","uiautomator","dump",remote);
      const xml = await device("exec-out","cat",remote);
      if (await focusedRole() !== role || m.revision !== revision) continue;
      if (recordAndroidScreen(dir,role,xml)) {
        m.lastSeen = new Date().toISOString();
        scanned.push(role + " 대화 수신");
      } else scanned.push(role + " 대화 화면 대기");
    } finally { await device("shell","rm","-f",remote).catch(() => {}); }
  }
  return scanned.join(" · ") || (connected ? "연결됨 · Cue 또는 Vooy 대화를 열어 주세요." : "에뮬레이터 실행 또는 ADB 연결 대기");
}
async function poll(dir: string) {
  const m = monitor(dir);
  if (m.busy || !settings(dir).enabled) return;
  m.busy = true;
  const rev = m.revision;
  try {
    const detail = await inspect(dir,m,rev);
    if (rev === m.revision) m.detail = detail;
  } catch {
    if (rev === m.revision) m.detail = "에뮬레이터 응답 대기 · 자동 재시도 중";
  } finally { m.busy = false; }
}
export function startAndroidSync(dir: string) {
  const m = monitor(dir);
  if (process.platform !== "win32" || m.timer) return;
  const tick = () => { void poll(dir).catch(() => { m.detail = "동기화 설정을 읽지 못했습니다."; }); };
  m.timer = setInterval(tick, 15000);
  m.timer.unref();
  tick();
}
export function setAndroidSync(dir: string, enabled: boolean) {
  writeTeamJson(dir, "bluestacks-sync.json", { enabled });
  const m = monitor(dir);
  m.revision++;
  m.detail = enabled ? "연결 확인 중" : "일시정지";
  startAndroidSync(dir);
  if (enabled) void poll(dir).catch(() => {});
}
export function androidStatus(dir: string, records: Snapshot[]) {
  const m = monitor(dir);
  return { enabled: settings(dir).enabled, detail: m.detail, lastSeen: m.lastSeen, records: records.length };
}

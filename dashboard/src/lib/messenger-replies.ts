import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { writeTeamJson } from "./team-feed";

const run = promisify(execFile);
export type MessengerRole = "Instinct" | "Poke";
const roles: MessengerRole[] = ["Instinct", "Poke"];
export const pokeTelegramWeb = "https://web.telegram.org/k/#@interaction_poke_bot";
export const isMessengerRole = (role: unknown): role is MessengerRole => role === "Instinct" || role === "Poke";
type Capture = { body: string; stamp: string };
type Reply = Capture & { id: string; at: string };
export type PokeTelegramBubble = {id:string;body:string;at:string;incoming:boolean};
type Saved = { enabled: boolean; replies: Reply[] };
type Worker = { busy: boolean; revision: number; state: "waiting" | "reading" | "error"; checkedAt?: string };
const registry = globalThis as typeof globalThis & { autossReplyWorkers?: Map<string, Worker>; autossReplyTimers?: Set<string> };
const filename = (role: MessengerRole) => "messenger-replies-" + role + ".json";
function saved(dir: string, role: MessengerRole): Saved {
  try { return JSON.parse(readFileSync(join(dir, filename(role)), "utf8")); }
  catch (e) { if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e; return { enabled: false, replies: [] }; }
}
function worker(dir: string, role: MessengerRole) {
  const workers = registry.autossReplyWorkers ??= new Map();
  const key = join(dir, role);
  if (!workers.has(key)) workers.set(key, { busy: false, revision: 0, state: "waiting" });
  return workers.get(key)!;
}
function stableStamp(raw: string, now: Date) {
  // Telegram can expose only the wall-clock time, without a date.
  if (raw.startsWith("의 ")) return raw.slice(2).trim();
  const relative = raw.match(/^(오늘|어제|Today|Yesterday)\s+/i);
  if (!relative) return raw;
  const day = new Date(now);
  if (/어제|Yesterday/i.test(relative[1])) day.setDate(day.getDate() - 1);
  const prefix = [day.getFullYear(), String(day.getMonth()+1).padStart(2,"0"), String(day.getDate()).padStart(2,"0")].join("-");
  return prefix + " " + raw.slice(relative[0].length).replace(/^의\s+/, "");
}
async function collect(dir: string, role: MessengerRole) {
  const w = worker(dir, role);
  if (w.busy || !saved(dir, role).enabled) return;
  const revision = w.revision;
  w.busy = true;
  try {
    const executable = join(process.cwd(), "..", "scripts", "windows", "ReadMessengerReplies.exe");
    const { stdout } = await run(executable, [role], { windowsHide: true, timeout: 16000, maxBuffer: 4 * 1024 * 1024, encoding: "utf8" });
    if (revision !== w.revision) return;
    const result = JSON.parse(stdout) as { matched: boolean; rows: Capture[] };
    w.checkedAt = new Date().toISOString();
    w.state = result.matched ? "reading" : "waiting";
    if (!result.matched || !result.rows.length) return;
    const store = saved(dir,role);
    if (!store.enabled) return;
    const ids = new Set(store.replies.map(r => r.id));
    const occurrences = new Map<string,number>();
    const now = new Date(w.checkedAt);
    const additions: Reply[] = [];
    for (const row of result.rows) {
      if (typeof row.body !== "string" || !row.body.trim() || typeof row.stamp !== "string") continue;
      const stamp = stableStamp(row.stamp, now);
      const signature = JSON.stringify([role, stamp, row.body]);
      const occurrence = occurrences.get(signature) ?? 0;
      occurrences.set(signature, occurrence+1);
      const id = createHash("sha256").update(signature + "|" + occurrence).digest("hex");
      if (!ids.has(id)) additions.push({ id, body: row.body, stamp, at: w.checkedAt });
    }
    if (additions.length) writeTeamJson(dir, filename(role), { ...store, replies: [...store.replies, ...additions] });
  } catch { if (revision === w.revision) w.state = "error"; }
  finally { w.busy = false; }
}
export function startMessengerSync(dir: string) {
  const timers = registry.autossReplyTimers ??= new Set();
  if (process.platform !== "win32" || timers.has(dir)) return;
  timers.add(dir);
  const poll = () => { for (const role of roles) void collect(dir,role).catch(() => {worker(dir,role).state="error";}); };
  setInterval(poll, 15000).unref();
  poll();
}
export function configureMessenger(dir: string, role: MessengerRole, enabled: boolean) {
  const data = saved(dir,role);
  writeTeamJson(dir, filename(role), {...data, enabled});
  const w = worker(dir,role);
  w.revision++;
  w.state = "waiting";
  startMessengerSync(dir);
  if (enabled) void collect(dir,role).catch(() => { w.state = "error"; });
}
export function messengerState(dir: string, role: MessengerRole) {
  const data = saved(dir,role);
  const w = worker(dir,role);
  return { enabled: data.enabled, state: w.state, checkedAt: w.checkedAt, count: data.replies.length, recent: data.replies.slice(-4).reverse() };
}
export function messengerEntries(dir: string, role: MessengerRole) {
  const channel = role === "Poke" ? "Telegram" : "WhatsApp";
  return saved(dir,role).replies.slice().reverse().map(r => ({...r, role, title: channel + " 답장 · " + r.stamp}));
}
export function enablePokeWebReceipts(dir: string) {
  const data = saved(dir, "Poke");
  if (!data.enabled) writeTeamJson(dir, filename("Poke"), { ...data, enabled: true });
}
export function assemblePokeTelegramReplies(bubbles: PokeTelegramBubble[]) {
  const packets: Omit<Reply,"stamp">[] = [];
  let parts: PokeTelegramBubble[] = [];
  for (const bubble of bubbles) {
    const {id, at, incoming} = bubble;
    const body = bubble.body.replace(/\r\n/g,"\n").trim();
    const timestamp = Date.parse(at);
    const number = Number(id);
    if (!incoming || !/^\d+$/.test(id) || !Number.isSafeInteger(number) || !Number.isFinite(timestamp) || !body) {
      parts = [];
      continue;
    }
    if (/^\[FROM:Poke\](?:\n|$)/.test(body)) parts = [];
    else {
      const last = parts.at(-1);
      if (!last || Number(last.id) + 1 !== number || timestamp < Date.parse(last.at) ||
          timestamp - Date.parse(parts[0].at) > 90_000 || parts.length >= 64 || /^\[FROM:/i.test(body)) {
        parts = [];
        continue;
      }
    }
    parts.push({...bubble,body});
    if (!/(?:^|\n)AH-END[ \t]*$/.test(body)) continue;
    const packet = parts.map(item => item.body).join("\n");
    if (packet.length <= 100_000 && /^\[FROM:Poke\][ \t]*\n+AH-DONE [\da-f-]{36} Poke[ \t]*(?:\n|$)/i.test(packet))
      packets.push({id,body:packet,at});
    parts = [];
  }
  return packets;
}
export function recordPokeWebReplies(dir:string,url:string,rows:{id:string;body:string;at:string}[]){
  if(url!==pokeTelegramWeb)return;
  const store=saved(dir,"Poke");if(!store.enabled)return;
  const ids=new Set(store.replies.map(r=>r.id));let changed=false;
  for(const row of rows){
    if(!/^\d+$/.test(row.id)||typeof row.body!=="string"||row.body.length>100000||!row.body.includes("[FROM:Poke]")||!Number.isFinite(Date.parse(row.at)))continue;
    const id=createHash("sha256").update(JSON.stringify([url,row.id,row.body])).digest("hex");if(ids.has(id))continue;
    store.replies.push({id,body:row.body,at:row.at,stamp:"Telegram Web · "+row.at});ids.add(id);changed=true;
  }
  if(changed)writeTeamJson(dir,filename("Poke"),store);
}

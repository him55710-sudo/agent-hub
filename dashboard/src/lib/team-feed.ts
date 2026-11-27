import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import { parseRoundtableBlocks, type NotionBlock } from "./roundtable";
import type { TeamFeed, TeamTask } from "./types";

export const TEAM_NOTION_PAGE = "421f4aa1-4014-81ff-bb5c-e9e412bdf442";
export const TEAM_NOTION_TASKS = "306f4aa1-4014-8149-853e-000b14050098";
export const TEAM_TASK_QUERY = `SELECT url, "내용", "상태", "담당 역할", "다음 인계", "팀 메일 단계", "date:마감일:start" FROM "collection://${TEAM_NOTION_TASKS}" ORDER BY "date:마감일:start" DESC LIMIT 100`;

export function readDotChatUrl(directory: string): string | undefined {
  try {
    const config = JSON.parse(readFileSync(join(dirname(directory), "connections", "dot-chat.json"), "utf8")) as { url?: unknown };
    if (typeof config.url === "string" && /^https:\/\/chatgpt\.com\/dots\/[a-z0-9~-]+$/i.test(config.url)) {
      return config.url;
    }
  } catch { /* The public ChatGPT entry point remains available without a local link. */ }
}

export function instinctUrl(value: unknown) {
  if (typeof value !== "string" || !/^\+[\d ()-]{7,24}$/.test(value.trim())) return;
  const digits=value.replace(/\D/g,"");
  if (/^[1-9]\d{6,14}$/.test(digits)) return "https://web.whatsapp.com/send?phone="+digits;
}
export function readInstinctUrl(directory: string) {
  try {
    const { number }=JSON.parse(readFileSync(join(dirname(directory),"connections","instinct-chat.json"),"utf8"));
    return instinctUrl(number);
  } catch { return undefined; }
}
export function saveInstinctContact(directory:string, number:string) {
  writeTeamJson(join(dirname(directory),"connections"),"instinct-chat.json",{ number });
}
export function readTeamFeed(directory: string): TeamFeed {
  try {
    return JSON.parse(readFileSync(join(directory, "team-feed.json"), "utf8")) as TeamFeed;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return { notionAt: null, mailAt: null, messages: [], tasks: [], mail: [] };
  }
}

export function writeTeamJson(directory: string, filename: string, value: unknown) {
  mkdirSync(directory, { recursive: true });
  const temp = join(directory, `.${randomUUID()}.tmp`);
  writeFileSync(temp, JSON.stringify(value, null, 2), { encoding: "utf8", flag: "wx", flush: true });
  const destination = join(directory, filename);
  try {
    for (let attempt=0;;attempt++) {
      try { renameSync(temp,destination); return; }
      catch(error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (process.platform !== "win32" || !["EACCES","EPERM","EBUSY"].includes(code || "") || attempt >= 5) throw error;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,8*(2**attempt));
      }
    }
  } catch (error) {
    try { unlinkSync(temp); } catch {}
    throw error;
  }
}

export function parseTeamMessages(page: string) {
  const blocks: NotionBlock[] = [];
  let active = false;
  const content = page.split("<content>").at(-1)?.split("</content>")[0] ?? page;
  for (const raw of content.split(/\r?\n/)) {
    const line = raw.trim().replace(/\\([\[\]])/g, "$1").replace(/<\/?(?:b|strong|code)>/gi, "").replace(/\*\*/g, "");
    const header = /^\[RT-(\d{4})\]\s*\[FROM:/i.exec(line);
    if (header) active = header[1] !== "0000";
    if (/^(#{1,6}\s|<\/?(?:details|toggle)\b)/i.test(line)) active = false;
    if (!active || !line) continue;
    const type = header ? "paragraph" : "quote";
    const text = line.replace(/^>\s*/, "").replace(/<br\s*\/?\s*>/gi, "\n").slice(0, 9000);
    blocks.push({ id: header ? `notion-rt-${header[1]}` : `notion-block-${blocks.length}`, type, [type]: { rich_text: [{ plain_text: text }] } });
  }
  return parseRoundtableBlocks(blocks).slice(-80);
}

export function parseTeamTasks(rows: Record<string, unknown>[]): TeamTask[] {
  const asText = (v: unknown) => typeof v === "string" ? v.trim().slice(0, 800) : "";
  return rows.map((row) => ({
    url: asText(row.url), title: asText(row["내용"]), state: asText(row["상태"]),
    role: asText(row["담당 역할"]), next: asText(row["다음 인계"]), mailStage: asText(row["팀 메일 단계"]),
    deadline: asText(row["date:마감일:start"]),
  })).filter((row) => row.title && /^https:\/\/(?:[\w-]+\.)?notion\.(?:so|com)\//i.test(row.url));
}

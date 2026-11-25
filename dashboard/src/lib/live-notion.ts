import { readFileSync } from "node:fs";
import { join } from "node:path";
import { callConnectedApp } from "./codex-apps";
import type { LiveMessage, LiveRoom } from "./live-types";
import { codexRoleLabel } from "./codex-roles";

export function liveNoteBatch(room: LiveRoom) {
  const entries = room.messages.filter(m => m.kind !== "activity");
  const index = entries.findIndex(m => m.id === room.notion?.lastMessageId);
  const fresh = entries.slice(index + 1);
  if (!fresh.length || !fresh.some(m => m.kind === "answer")) return;
  // Keep the full transcript locally; export bounded batches and label any excerpt.
  let size = 0;
  const batch: LiveMessage[] = [];
  for (const entry of fresh) {
    if (size + entry.body.length > 18000 && batch.length) break;
    batch.push({ ...entry, body: entry.body.slice(0, 18000) });
    size += batch.at(-1)!.body.length;
  }
  return { marker: `CODEX-LOG ${room.id}:${batch.at(-1)!.id}`, lastMessageId: batch.at(-1)!.id,
    content: `\n\n## Codex 개발 기록 · ${room.title.replace(/[\r\n]/g," ")}\n\n실행 주체: 현재 PC의 Codex 역할 세션 · 외부 서비스의 실행 기록과 별개입니다. 전체 대화와 명령 출력은 Agent Hub의 해당 프로젝트 작업실에 보관합니다.\n\n` +
      batch.map(m => `### ${codexRoleLabel(m.from)} → ${codexRoleLabel(m.to)} · ${m.at}\n\n${m.body}${m.body.length < fresh.find(f=>f.id===m.id)!.body.length ? "\n\n(긴 메시지의 앞부분입니다. 전체 원문은 작업실에 있습니다.)" : ""}`).join("\n\n") };
}

export async function writeLiveNote(directory: string, room: LiveRoom) {
  const config = JSON.parse(readFileSync(join(directory,"service-control.json"),"utf8")) as {pageId?:string};
  if (!config.pageId) throw Error("Notion 운영 기록 페이지를 먼저 연결하세요.");
  const batch = liveNoteBatch(room);
  if (!batch) return;
  const page = await callConnectedApp<{text:string}>("notion.fetch", {id:config.pageId});
  if (!page.text.includes(batch.marker)) await callConnectedApp("notion.notion-update-page", {
    page_id:config.pageId,command:"insert_content",position:{type:"end"},
    content:batch.content + `\n\n${batch.marker}`,
  });
  return { lastMessageId:batch.lastMessageId,pageId:config.pageId };
}

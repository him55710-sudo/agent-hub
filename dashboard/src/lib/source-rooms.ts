import { readFileSync } from "node:fs";
import { join } from "node:path";
import { readLocalRoundtable } from "./local-roundtable";
import { readTeamFeed, writeTeamJson } from "./team-feed";
import { deliveries, knownThread } from "./team-inbox";
import type { SourceRoom } from "./project-library";
export function readSourceRooms(dir: string): SourceRoom[] {
  try {
    return JSON.parse(readFileSync(join(dir, "source-rooms.json"), "utf8"));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw e;
  }
}
export function bindSourceRoom(
  dir: string,
  kind: string,
  id: string,
  project: string,
) {
  const rooms = readSourceRooms(dir),
    old = rooms.find((r) => r.kind === kind && r.id === id);
  if (old?.project === project) return old;
  let room: SourceRoom;
  if (kind === "chat") {
    const job = readLocalRoundtable(dir).jobs?.find(
      (j) => (j.chatId || j.id) === id && !j.projectStep,
    );
    if (!job) throw Error("기존 개별 대화를 선택하세요.");
    room = {
      kind,
      project,
      id,
      role: job.role,
      title: job.topic || job.requestRtId,
      at: job.updatedAt,
    };
  } else if (kind === "mail") {
    const thread = knownThread(dir, id);
    if (!thread) throw Error("연결된 팀 메일을 선택하세요.");
    const latest = readTeamFeed(dir)
      .mail.filter((m) => m.threadId === id)
      .sort((a, b) => b.at.localeCompare(a.at))[0];
    const sent = deliveries(dir).find((d) => d.threadId === id);
    room = {
      kind,
      project,
      id,
      role: thread.role,
      title: sent?.topic || thread.subject,
      at: latest?.at || sent?.at || new Date().toISOString(),
    };
  } else throw Error("지원하지 않는 대화입니다.");
  writeTeamJson(dir, "source-rooms.json", [
    ...rooms.filter((r) => r !== old),
    room,
  ]);
  return room;
}

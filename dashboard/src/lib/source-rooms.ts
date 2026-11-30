import { readFileSync } from "node:fs";
import { join } from "node:path";
import { readLocalRoundtable } from "./local-roundtable";
import { readTeamFeed, writeTeamJson } from "./team-feed";
import { deliveries, knownThread } from "./team-inbox";
import type { SourceRoom } from "./project-library";
import { readRuns } from "./project-store";
import { readFolders } from "./project-folders";
import { projectChoices } from "./project-plan";
import { createProjectClassifier } from "./project-classification";
import { sealedMail } from "./team-inbox";
function savedRooms(dir: string): SourceRoom[] {
  try { return JSON.parse(readFileSync(join(dir,"source-rooms.json"),"utf8")); }
  catch(error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; return []; }
}
export function readSourceRooms(dir: string): SourceRoom[] {
  const manual = savedRooms(dir);
  const feed = readTeamFeed(dir), runs = readRuns(dir), projects = projectChoices(feed.tasks,readFolders(dir));
  const classify=createProjectClassifier(projects);
  const privateMail = sealedMail(dir);
  const candidates = new Map<string,SourceRoom>();
  for (const job of readLocalRoundtable(dir).jobs || []) {
    if (job.projectStep) continue;
    const id = job.chatId || job.id, key = "chat:"+id;
    const previous = candidates.get(key);
    if (previous && previous.at >= job.updatedAt) continue;
    candidates.set(key,{kind:"chat",id,role:job.role,title:job.topic || job.requestRtId,at:job.updatedAt,
      project:classify((job.topic || "")+"\n"+("prompt" in job && typeof job.prompt==="string" ? job.prompt : "")) || "",assignment:"automatic"});
  }
  for (const mail of feed.mail) {
    if (!mail.threadId || privateMail.hidden(mail)) continue;
    const key = "mail:"+mail.threadId, previous = candidates.get(key);
    if (previous && previous.at >= mail.at) continue;
    const run = runs.find(run=>run.stages.some(step=>step.threadId===mail.threadId || step.mailReplyThreadId===mail.threadId));
    candidates.set(key,{kind:"mail",id:mail.threadId,role:mail.role || mail.inboxAgent || "미배정",title:mail.subject,at:mail.at,
      project:run?.project || classify(mail.subject+"\n"+mail.snippet) || "",assignment:"automatic"});
  }
  for (const room of manual) candidates.set(room.kind+":"+room.id,room);
  return [...candidates.values()];
}
export function bindSourceRoom(
  dir: string,
  kind: string,
  id: string,
  project: string,
) {
  const rooms = savedRooms(dir),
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
    {...room,assignment:"manual"},
  ]);
  return room;
}

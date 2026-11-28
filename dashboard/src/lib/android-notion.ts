import { readRuns } from "./project-store";
import { sealed } from "./kirio";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { androidJobs, type AndroidJob } from "./android-bridge";
import { callConnectedApp } from "./codex-apps";
import { writeTeamJson } from "./team-feed";
import {archiveEnabled} from "./notion-archive";

export type AndroidNote = { marker: string; pageId: string; state: "saved" | "retry"; at: string; detail?: string };
function read<T>(dir: string, name: string, fallback: T): T {
  try { return JSON.parse(readFileSync(join(dir, name), "utf8")); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return fallback; throw error; }
}
export const androidNotes = (dir: string) => read<Record<string, AndroidNote>>(dir, "android-notion.json", {});
export function androidNote(job: AndroidJob) {
  if (job.state !== "reply" || !job.reply || !job.device) return;
  if (job.origin && job.body.startsWith("Context part ") && job.reply.trim() === "AH-CONTEXT-OK " + job.id) return;
  const hash = createHash("sha256").update(job.reply).digest("hex").slice(0, 20);
  const marker = `ANDROID-REPLY ${job.id}:${hash}`;
  const excerpt = job.reply.slice(0, 12000);
  return { marker, content: `\n\n## 실제 ${job.role} 앱 · 요청과 응답\n\n실행 주체: ${job.device.package} · ${job.device.runtime} · 로컬 ADB\n\n요청 ID: ${job.id}\n\n요청 시각: ${job.at} · 답변 확인: ${job.replyAt}${job.origin ? `\n\n프로젝트: ${job.origin.title} · 전달 근거: ${job.origin.from}\n\n[이 PC의 프로젝트 대화](http://127.0.0.1:39217/#room/${job.origin.runId})` : ""}\n\n### ${job.origin ? "Agent Hub가 전달한 프로젝트 요청" : "오너 요청"}\n\n${job.body}\n\n### 실제 앱 답변\n\n${excerpt}${excerpt.length < job.reply.length ? "\n\n(긴 답변의 앞부분입니다. 전체 원문은 이 PC의 Agent Hub에 보관합니다.)" : ""}\n\n${marker}` };
}
const host = globalThis as typeof globalThis & { androidNoteWriters?: Set<string> };
export async function syncAndroidNotes(dir: string) {
  // The V2 journal stores the complete request and reply in bounded pages.
  if(archiveEnabled(dir))return;
  const writers = host.androidNoteWriters ??= new Set();
  if (writers.has(dir)) return;
  writers.add(dir);
  try {
    const { pageId } = read<{ pageId?: string }>(dir, "service-control.json", {});
    if (!pageId) return;
    const notes = androidNotes(dir);
    const sealedJobs = new Set(readRuns(dir).flatMap(run => run.stages.filter(step => sealed(run, step)).flatMap(step => [step.id,step.androidJobId,...(step.androidContextIds || [])])));
    const hiddenRuns = new Set(readRuns(dir).filter(run=>run.council && !run.council.rounds.at(-1)?.closed && (run.council.rounds.at(-1)?.agenda.endsWith("Vote") || run.council.rounds.at(-1)?.agenda==="roles")).map(run=>run.id));
    const pending = androidJobs(dir).map(job => ({ job, note: androidNote(job) })).filter(({ job, note }) => {
      const prior = notes[job.id];
      if (sealedJobs.has(job.id) || (job.body.startsWith("Context part ") && job.origin && hiddenRuns.has(job.origin.runId)) || !note || (prior?.state === "saved" && prior.marker === note.marker && prior.pageId === pageId)) return false;
      return prior?.state !== "retry" || Date.now() - Date.parse(prior.at) >= 60000;
    }).slice(0, 6);
    if (!pending.length) return;
    let text: string;
    try { text = (await callConnectedApp<{ text: string }>("notion.fetch", { id: pageId })).text; }
    catch (error) {
      for (const { job, note } of pending) notes[job.id] = { marker: note!.marker, pageId, state: "retry", at: new Date().toISOString(), detail: (error as Error).message.slice(0, 300) };
      writeTeamJson(dir, "android-notion.json", notes);
      return;
    }
    for (const { job, note } of pending) {
      try {
        if (!text.split(/\r?\n/).includes(note!.marker)) {
          await callConnectedApp("notion.notion-update-page", { page_id: pageId, command: "insert_content", position: { type: "end" }, content: note!.content });
          text += "\n" + note!.marker;
        }
        notes[job.id] = { marker: note!.marker, pageId, state: "saved", at: new Date().toISOString() };
      } catch (error) {
        notes[job.id] = { marker: note!.marker, pageId, state: "retry", at: new Date().toISOString(), detail: (error as Error).message.slice(0, 300) };
      }
      writeTeamJson(dir, "android-notion.json", notes);
    }
  } finally { writers.delete(dir); }
}

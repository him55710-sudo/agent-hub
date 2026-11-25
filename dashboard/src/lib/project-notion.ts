import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { callConnectedApp } from "./codex-apps";
import { projectMailReply } from "./project-mail";
import { projectMessengerReply } from "./project-messenger";
import {pokeNotionReply} from "./poke-notion";
import {browserResult} from "./project-browser";
import {cueWebhookResult} from "./project-cue";
import { readRuns } from "./project-store";
import { TEAM_GMAIL, teamMailRoute } from "./team-channels";
import { writeTeamJson } from "./team-feed";
import type { ProjectRun, Step } from "./project-plan";

type Note = {marker:string;pageId:string;state:"saved"|"retry";at:string;detail?:string};
function read<T>(dir:string,name:string,fallback:T):T {
  try{return JSON.parse(readFileSync(join(dir,name),"utf8"));}
  catch(error){if((error as NodeJS.ErrnoException).code==="ENOENT")return fallback;throw error;}
}
export const projectServiceNotes=(dir:string)=>read<Record<string,Note>>(dir,"project-notion.json",{});
export function projectServiceNote(run:ProjectRun,step:Step) {
  if(run.mode==="codex" || step.androidJobId || step.status!=="done" || !step.result)return;
  const recipient=run.mode==="connected"&&step.role==="Poke" ? TEAM_GMAIL : teamMailRoute(step.role).recipient;
  const messenger=step.messengerReply && projectMessengerReply(step,[step.messengerReply]);
  const notion=step.role==="Poke"&&step.pokeReplyChannel==="notion"&&step.notionReply&&step.started&&step.notionReply.pageId===step.pokeNotionPageId
    ? pokeNotionReply(step.notionReply.body,step.id,step.notionReply.pageId,step.started,step.notionReply.at,step.notionReply.pageEditedAt,step.pokeRequestId||step.id) : undefined;
  const mail=step.threadId&&step.replies?.length ? projectMailReply(step.replies.map(reply=>({...reply,bodyAvailable:true})),step,recipient) : undefined;
  const browser=browserResult(step);
  const cue=cueWebhookResult(step);
  const proof=cue ? {result:cue,at:step.cueWebhookReply!.at} : browser ? {result:browser,at:step.browserReply!.at} : notion ? {result:notion.result,at:notion.notionReply.at} : messenger ? {result:messenger.result,at:messenger.finished} : mail;
  // Owner-supplied handoffs and uncorrelated mail are never labeled as service replies.
  if(proof?.result!==step.result)return;
  const source=cue ? `실제 Cue 인증 웹훅 요청 · 결과 메일 ${step.cueWebhookReply!.messageId} · 발신 ${step.cueWebhookReply!.from}` : browser ? `실제 ${step.role==="Dot"?"개인 Dot 웹 대화":"Instinct WhatsApp"} · 원문 번호 ${step.browserReply!.messageId}` : notion ? "Poke V2 API 요청과 같은 번호의 Notion 완료 기록" : messenger ? `실제 ${messenger.messengerReply.channel} 수신 · 기록 번호 ${messenger.messengerReply.id}` : `${recipient} · ${step.role==="Poke"&&run.mode==="connected"?"Poke V2 API 호출 후 팀 메일 회신":"전용 메일 스레드 회신"}`;
  const link=cue ? `[Cue 실제 결과 메일](https://mail.google.com/mail/u/0/#all/${step.cueWebhookReply!.threadId})` : browser ? `[실제 서비스 대화 원본](${step.browserReply!.url})` : notion ? `[원본 Notion 완료 기록](https://www.notion.so/${notion.notionReply.pageId.replaceAll("-","")})` : messenger ? `[원본 메신저 수신 기록](http://127.0.0.1:39217/#agent/${step.role}/records)` : `[원본 Gmail 스레드](https://mail.google.com/mail/u/0/#all/${step.threadId})`;
  const hash=createHash("sha256").update(step.result).digest("hex").slice(0,20),marker=`PROJECT-SERVICE-REPLY ${step.id}:${hash}`;
  const excerpt=step.result.slice(0,12000),brief=run.turns?.find(turn=>turn.id===step.turnId)?.brief||run.brief;
  return {marker,content:`\n\n## 실제 ${step.role} 연결 서비스 · 프로젝트 회신\n\n프로젝트: ${run.title}\n\n요청 ID: ${step.id}\n\n실제 수신 경로: ${source}\n\n${link} · [이 PC의 프로젝트](http://127.0.0.1:39217/#room/${run.id})\n\n요청 시각: ${step.started} · 실제 회신: ${proof.at}\n\n### 오너 요청\n\n${brief}\n\n### 실제 완료 회신\n\n${excerpt}${excerpt.length<step.result.length?"\n\n(긴 회신의 앞부분입니다. 전체 원문은 Hub와 원본 대화에 보관합니다.)":""}\n\n${marker}`};
}
const host=globalThis as typeof globalThis & {projectNoteWriters?:Set<string>};
export async function syncProjectServiceNotes(dir:string) {
  const writers=host.projectNoteWriters??=new Set();if(writers.has(dir))return;writers.add(dir);
  try {
    const {pageId}=read<{pageId?:string}>(dir,"service-control.json",{});if(!pageId)return;
    const notes=projectServiceNotes(dir),pending=readRuns(dir).flatMap(run=>run.stages.map(step=>({step,note:projectServiceNote(run,step)}))).filter(({step,note})=>{
      const prior=notes[step.id];return note && !(prior?.state==="saved"&&prior.marker===note.marker&&prior.pageId===pageId) && !(prior?.state==="retry"&&Date.now()-Date.parse(prior.at)<60000);
    }).slice(0,4);
    if(!pending.length)return;
    let text="";
    try{text=(await callConnectedApp<{text:string}>("notion.fetch",{id:pageId})).text;}
    catch(error){for(const {step,note} of pending)notes[step.id]={marker:note!.marker,pageId,state:"retry",at:new Date().toISOString(),detail:(error as Error).message.slice(0,300)};writeTeamJson(dir,"project-notion.json",notes);return;}
    for(const {step,note} of pending) {
      try {
        if(!text.includes(note!.marker)){await callConnectedApp("notion.notion-update-page",{page_id:pageId,command:"insert_content",position:{type:"end"},content:note!.content});text+="\n"+note!.marker;}
        notes[step.id]={marker:note!.marker,pageId,state:"saved",at:new Date().toISOString()};
      }catch(error){notes[step.id]={marker:note!.marker,pageId,state:"retry",at:new Date().toISOString(),detail:(error as Error).message.slice(0,300)};}
      writeTeamJson(dir,"project-notion.json",notes);
    }
  }finally{writers.delete(dir);}
}

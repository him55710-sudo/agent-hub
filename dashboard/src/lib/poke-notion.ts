import {callConnectedApp} from "./codex-apps";
import {completedPacket,type Step} from "./project-plan";
import {sharedReports,type AgentQuestion} from "./agent-questions";
import {createHash,randomUUID} from "node:crypto";
import type {ProjectRun} from "./project-plan";
export type PokeNotionReply={pageId:string;body:string;at:string;pageEditedAt?:string};
type Page={text:string;page_last_edited_at?:string};
export function pokeReplyChannel(step:Pick<Step,"pokeReplyChannel"|"started">) {
  return step.pokeReplyChannel ?? (step.started ? "mail" : "notion");
}
export function pokeNotionInstructions(step:Step,project:string,pageId:string) {
  const requestId=step.pokeRequestId||step.id;
  if(step.messageVersion===2)return [
    "결과를 기존 Notion 회신 페이지 끝에 일반 텍스트 문단으로 추가해 주세요. 코드 블록이나 인용 블록은 사용하지 마세요. 아래 연결 표지와 각 항목은 각각 새 줄에 적어 주세요. 기존 글은 보존합니다. 사용자 승인 범위의 내부 기록입니다. 같은 회신을 기존 Telegram 대화에도 남겨 주세요.\nhttps://www.notion.so/"+pageId.replaceAll("-",""),
    `실제 업무를 완료하면 아래 연결 표지 사이에 결과와 근거를 적어 주세요.\n[FROM:Poke]\nAH-DONE ${step.id} Poke\nrequest_id: ${requestId}\n(실제 결과)\nAH-END`,
    `사용자 확인이 필요하면 [FROM:Poke], request_id: ${requestId}와 함께 AUTOSS-ASK | ${step.id}-1 | ${project} | (질문)을 남겨 주세요. Hub가 답을 같은 대화로 전달합니다.`,
  ];
  return [
    `Use the existing connected Notion roundtable https://www.notion.so/${pageId.replaceAll("-","")} as the response channel. Append each response as a new plain-text paragraph at the END and preserve existing records. This internal document write is requested by the owner. Repeat your response in the existing Telegram chat. No Gmail creation or sending is needed. Use existing permissions only; if access is unavailable report the blocker in Telegram.`,
    `When the work is complete, append this packet with the actual result:\n[FROM:Poke]\nAH-DONE ${step.id} Poke\nrequest_id: ${requestId}\n(실제 결과와 근거)\nAH-END`,
    `When owner input is required, append a question instead of claiming completion:\n[FROM:Poke]\nrequest_id: ${requestId}\nAUTOSS-ASK | ${step.id}-1 | ${project} | (실제 확인 질문)\nWait for the owner's answer. Agent Hub forwards the answer back to this same Poke conversation.`,
  ];
}
function plainNotion(text:string) {
  const content=text.match(/<content>([\s\S]*?)<\/content>/)?.[1]??text;
  return content.replace(/<br\s*\/?>/gi,"\n").replace(/```[\s\S]*?```/g,"").replace(/^>.*$/gm,"").replace(/\\([_\[\]])/g,"$1").replace(/\r\n/g,"\n");
}
function currentReceipt(id:string,started:string,at:string,pageEditedAt?:string,requestId=id) {
  return /^[a-f0-9-]{36}$/i.test(id)&&/^[a-f0-9-]{36}$/i.test(requestId)&&Number.isFinite(Date.parse(started))&&Number.isFinite(Date.parse(at))&&Date.parse(at)>=Date.parse(started)
    && (!pageEditedAt || (Number.isFinite(Date.parse(pageEditedAt))&&Date.parse(pageEditedAt)>=Date.parse(started)));
}
export function pokeNotionReply(text:string,id:string,pageId:string,started:string,at:string,pageEditedAt?:string,requestId=id) {
  if(!currentReceipt(id,started,at,pageEditedAt,requestId))return;
  const plain=plainNotion(text);
  const pattern=new RegExp(`^\\[FROM:Poke\\][ \\t]*\\n(?:[ \\t]*\\n)*AH-DONE ${id} Poke[ \\t]*\\n[\\s\\S]*?^AH-END[ \\t]*(?=\\n|$)`,"gm");
  for(const match of [...plain.matchAll(pattern)].reverse()) {
    const body=match[0].trim(),result=completedPacket(body,id,"Poke",true);
    if(result && new RegExp(`\\brequest_id\\s*:\\s*${requestId}\\b`).test(result))return {result,notionReply:{pageId,body,at,...(pageEditedAt?{pageEditedAt}:{})} satisfies PokeNotionReply};
  }
}
export function pokeNotionResponse(text:string,id:string,pageId:string,started:string,at:string,pageEditedAt?:string,requestId=id,project?:string) {
  const completed=pokeNotionReply(text,id,pageId,started,at,pageEditedAt,requestId);if(completed)return completed;
  if(!currentReceipt(id,started,at,pageEditedAt,requestId))return;
  const blocks=plainNotion(text).split(/(?=^\[FROM:[A-Za-z]+\][ \t]*$)/m);
  for(const body of blocks.reverse()) {
    if(!body.startsWith("[FROM:Poke]\n") || !new RegExp(`\\brequest_id\\s*:\\s*${requestId}\\b`).test(body))continue;
    const reports=sharedReports(body).filter(report=>(report.key===id||report.key.startsWith(id+"-"))&&(!project||!report.project||report.project===project));
    const closed=new Set(reports.filter(report=>report.closed).map(report=>report.key));
    const report=reports.findLast(report=>report.question&&!closed.has(report.key));
    if(report)return {question:report.question!,reportId:report.key,notionReply:{pageId,body:body.trim(),at,...(pageEditedAt?{pageEditedAt}:{})} satisfies PokeNotionReply};
  }
}
export function pokeClarification(step:Step,answer:string,project:string) {
  const current=step.notionReply;
  if(step.role!=="Poke"||step.pokeReplyChannel!=="notion"||step.status!=="attention"||!current||!step.started||!answer.trim())throw Error("실제 Poke의 확인 요청을 받은 뒤 답할 수 있습니다.");
  const response=pokeNotionResponse(current.body,step.id,current.pageId,step.started,current.at,current.pageEditedAt,step.pokeRequestId||step.id,project);
  if(!response||!("question" in response))throw Error("현재 요청 번호와 일치하는 실제 Poke 질문이 필요합니다.");
  return {pokeRequestId:randomUUID(),pokeReplyHistory:[...(step.pokeReplyHistory||[]),{requestId:step.pokeRequestId||step.id,started:step.started,reply:current}],feedback:answer.trim().slice(0,4000),status:"pending" as const,pokeDelivery:undefined,notionReply:undefined,nativeReply:undefined,started:undefined,nextCheck:0,quota:false,detail:undefined};
}
export function pokeNotionQuestions(runs:ProjectRun[]) {
  const questions:AgentQuestion[]=[];
  for(const run of runs)for(const step of run.stages) {
    if(step.role!=="Poke"||step.pokeReplyChannel!=="notion")continue;
    const records=[...(step.pokeReplyHistory||[]).map(record=>({...record,closed:true})),...(step.notionReply&&step.started?[{requestId:step.pokeRequestId||step.id,started:step.started,reply:step.notionReply,closed:step.status==="done"}]:[])];
    for(const record of records) {
      if(record.reply.pageId!==step.pokeNotionPageId)continue;
      const response=pokeNotionResponse(record.reply.body,step.id,record.reply.pageId,record.started,record.reply.at,record.reply.pageEditedAt,record.requestId,run.project);
      if(!response||!("question" in response))continue;
      const id=createHash("sha256").update(JSON.stringify(["poke-notion-question",run.id,step.id,record.requestId,response.reportId])).digest("hex").slice(0,32);
      questions.push({id,role:"Poke",source:"Notion",question:response.question,at:record.reply.at,url:`#room/${run.id}/${step.id}`,topic:run.title,project:run.project,runId:run.id,stepId:step.id,reportId:response.reportId,closed:record.closed,via:"Poke API · Notion"});
    }
  }
  return questions;
}
const host=globalThis as typeof globalThis & {pokeResultPages?:Map<string,{at:number;request:Promise<{page:Page;at:string}>}>};
export async function readPokeNotionReply(pageId:string,id:string,started:string,requestId=id,project?:string) {
  if(!/^[a-f0-9-]{36}$/i.test(pageId))throw Error("Poke 결과용 Notion 페이지를 확인하세요.");
  const cache=host.pokeResultPages??=new Map();let entry=cache.get(pageId);
  if(!entry || (entry.at>0&&Date.now()-entry.at>=8000)) {
    entry={at:0,request:callConnectedApp<Page>("notion.fetch",{id:pageId}).then(page=>{entry!.at=Date.now();return {page,at:new Date().toISOString()};})};
    cache.set(pageId,entry);entry.request.catch(()=>{if(cache.get(pageId)===entry)cache.delete(pageId);});
  }
  const {page,at}=await entry.request;
  return pokeNotionResponse(page.text,id,pageId,started,at,page.page_last_edited_at,requestId,project);
}

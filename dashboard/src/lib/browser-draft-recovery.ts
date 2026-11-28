import {join} from "node:path";
import {createHash} from "node:crypto";
import {readLocalJson} from "./local-json";
import {writeTeamJson} from "./team-feed";
import {browserConfig,browserJobs,egoExistingDraft,holdBrowserAutomation,resumeUnsentBrowserDraft} from "./browser-bridge";
import {egoTaskBusy,invokeEgo} from "./ego-bridge";
import {busWireMessage,markBusDelivery,messageId,readBus} from "./agent-message-bus";
import {readRuns} from "./project-store";

export type SavedBrowserDraft={id:string;messageId:string;sessionId:string;projectId:string;role:"Instinct";target:string;
  body:string;hash:string;at:string;sourceRequestId?:string;sourceTitle?:string;sourceProjectId?:string;
  state:"reviewed"|"parking"|"uncertain"|"parked"|"restored";parkedAt?:string;restoredAt?:string;issue?:string};
const file="browser-draft-recovery.json";
const busy=new Set<string>();
export const savedBrowserDrafts=(dir:string)=>readLocalJson<SavedBrowserDraft[]>(join(dir,file),[]);
function save(dir:string,record:SavedBrowserDraft){
 const list=savedBrowserDrafts(dir),index=list.findIndex(row=>row.id===record.id);
 if(index<0)list.push(record);else list[index]=record;
 writeTeamJson(dir,file,list);return record;
}
function blockedJob(dir:string,id:string){
 const state=readBus(dir),message=state.messages.find(m=>m.id===id),session=state.sessions.find(s=>s.id===message?.sessionId);
 const job=browserJobs(dir).find(j=>j.id===id);
 if(!message||!session?.active||message.to!=="Instinct"||!job||job.role!=="Instinct"||job.driver!=="ego"||
   job.origin.runId!=="bus:"+session.id||job.origin.stepId!==id||job.body!==busWireMessage(message,session)||
   job.state!=="attention"||job.detail!==egoExistingDraft||job.outgoing||job.providerPending||job.reply)
   throw Error("기존 초안 때문에 발송 전에 멈춘 실제 Instinct 요청을 선택하세요.");
 return {message,session,job};
}
async function control<T>(dir:string,target:string,action:(inspect:(kind:"draft-read"|"draft-park"|"draft-restore",body?:string)=>ReturnType<typeof invokeEgo>)=>Promise<T>,invoke=invokeEgo){
 if(busy.has(dir))throw Error("다른 초안 확인이 진행 중입니다.");
 busy.add(dir);holdBrowserAutomation(dir,true);
 try{
  const end=Date.now()+10000;
  while(egoTaskBusy(dir)||(globalThis as {screenCaptureBusy?:boolean}).screenCaptureBusy){
   if(Date.now()>end)throw Error("진행 중인 화면 확인이 끝난 뒤 다시 눌러 주세요.");
   await new Promise(resolve=>setTimeout(resolve,100));
  }
  const config=browserConfig(dir);
  if(config.transport!=="ego"||!config.egoSpaceId||config.bindings.Instinct?.url!==target||config.bindings.Instinct.recipient!=="Instinct")
   throw Error("초안을 확인한 실제 Instinct 대화의 연결을 유지해 주세요.");
  const inspect=async(kind:"draft-read"|"draft-park"|"draft-restore",expectedDraft?:string)=>{
   holdBrowserAutomation(dir,true);
   const result=await invoke(dir,{spaceId:config.egoSpaceId!,spaceName:config.egoSpaceName,bindings:config.bindings,
     action:kind,role:"Instinct",manualControl:true,allowClaim:true,expectedDraft});
   if(!result.ready||result.url!==target||typeof result.draft!=="string")throw Error("실제 Instinct 입력칸의 원문을 확인하지 못했습니다.");
   return result;
  };
  return await action(inspect);
 }finally{holdBrowserAutomation(dir,false);busy.delete(dir);}
}
export async function reviewBrowserDraft(dir:string,sourceId:string,id:string,invoke=invokeEgo){
 if(!messageId(id))throw Error("초안 보관 번호가 필요합니다.");
 const previous=savedBrowserDrafts(dir).find(row=>row.id===id);
 if(previous){if(previous.messageId!==sourceId)throw Error("다른 초안에 사용한 보관 번호입니다.");return previous;}
 const {message,job}=blockedJob(dir,sourceId);
 return control(dir,job.target,async inspect=>{
  const {draft:body}=await inspect("draft-read");
  if(!body||body.length>40000)throw Error("보관할 기존 초안이 없거나 입력 한도를 넘었습니다.");
  const sourceRequestId=body.match(/^request_id:\s*([a-f\d-]{36})\b/)?.[1];
  const old=sourceRequestId&&browserJobs(dir).find(row=>row.id===sourceRequestId&&row.role==="Instinct"&&row.target===job.target);
  const originalProject=old&&readRuns(dir).find(run=>run.id===old.origin.runId)?.project;
  return save(dir,{id,messageId:sourceId,sessionId:message.sessionId,projectId:message.projectId,role:"Instinct",target:job.target,
    body,hash:createHash("sha256").update(body).digest("hex"),at:new Date().toISOString(),state:"reviewed",
    ...(sourceRequestId?{sourceRequestId}:{}),...(old?{sourceTitle:old.origin.title}:{}),...(originalProject?{sourceProjectId:originalProject}:{})});
 },invoke);
}
export async function parkBrowserDraft(dir:string,id:string,invoke=invokeEgo){
 const record=savedBrowserDrafts(dir).find(row=>row.id===id);
 if(!record)throw Error("먼저 실제 초안 원문을 확인하고 보관하세요.");
 if(record.state==="parked")return record;
 if(record.state==="restored")throw Error("이미 복원한 초안입니다. 현재 입력칸을 새로 확인하세요.");
 if(record.state!=="reviewed"){
  const message=readBus(dir).messages.find(m=>m.id===record.messageId),job=browserJobs(dir).find(j=>j.id===record.messageId);
  const session=readBus(dir).sessions.find(s=>s.id===record.sessionId);
  if(message&&session&&job&&job.role===record.role&&job.target===record.target&&job.origin.runId==="bus:"+record.sessionId&&
    job.origin.stepId===record.messageId&&job.body===busWireMessage(message,session)&&job.state!=="attention"){
    record.state="parked";record.parkedAt??=new Date().toISOString();delete record.issue;return save(dir,record);
  }
 }
 blockedJob(dir,record.messageId);
 return control(dir,record.target,async inspect=>{
  const {draft}=await inspect("draft-read");
  if(draft!==record.body&&!(record.state!=="reviewed"&&draft===""))throw Error("원문을 확인한 뒤 초안이 바뀌었습니다. 다시 확인하세요.");
  record.state="parking";delete record.issue;save(dir,record); // flush original before clearing the composer
  try{
   if(draft)await inspect("draft-park",record.body);
   markBusDelivery(dir,record.messageId,"accepted");
   resumeUnsentBrowserDraft(dir,record.messageId);
   record.state="parked";record.parkedAt=new Date().toISOString();return save(dir,record);
  }catch(error){record.state="uncertain";record.issue=error instanceof Error?error.message:"초안 보관 상태를 다시 확인하세요.";save(dir,record);throw error;}
 },invoke);
}
export async function restoreBrowserDraft(dir:string,id:string,invoke=invokeEgo){
 const record=savedBrowserDrafts(dir).find(row=>row.id===id);
 if(!record||record.state!=="parked")throw Error("보관을 마친 초안을 선택하세요.");
 if(readBus(dir).messages.some(m=>m.to==="Instinct"&&m.attemptAt&&m.delivery!=="received")||
   browserJobs(dir).some(j=>j.role==="Instinct"&&["queued","claimed","prepared","sending"].includes(j.state)))
   throw Error("진행 중인 Instinct 대화가 끝난 뒤 복원하세요.");
 return control(dir,record.target,async inspect=>{
  await inspect("draft-restore",record.body);
  record.state="restored";record.restoredAt=new Date().toISOString();return save(dir,record);
 },invoke);
}

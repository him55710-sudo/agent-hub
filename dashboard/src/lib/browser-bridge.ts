import {createHash,randomBytes,randomUUID,timingSafeEqual} from "node:crypto";
import {readLocalJson} from "./local-json";
import {join} from "node:path";
import {WebSocketServer,WebSocket} from "ws";
import {writeTeamJson,readDotChatUrl,readInstinctUrl} from "./team-feed";
import {readRuns,runsFile} from "./project-store";
import {activeSteps,completedPacket} from "./project-plan";
import {pendingPokeBallot,roundSteps,transportHeldContestRound} from "./kirio";
import {dotRenderedLinkPattern} from "./dot-outgoing";
import {contestDeadline} from "./contest-desk";
import {busMaySend,pendingBusReplies,readBus,replyPacket} from "./agent-message-bus";
import {assemblePokeTelegramReplies,enablePokeWebReceipts,messengerState,pokeTelegramWeb,recordPokeWebReplies,type PokeTelegramBubble} from "./messenger-replies";
import {projectMessengerReply,waitingPokeReceiptSteps} from "./project-messenger";

export type BrowserRole="Dot"|"Instinct";
export type BrowserReceipt={role:BrowserRole;direction:"received";body:string;messageId:string;url:string;at:string};
type BrowserOutgoing = { body: string; messageId: string; url: string; at: string };
export type BrowserJob={id:string;role:BrowserRole;body:string;target:string;at:string;driver?:"ego"|"extension";state:"queued"|"claimed"|"prepared"|"sending"|"sent"|"reply"|"attention"|"uncertain";detail?:string;preflightStopped?:true;origin:{runId:string;stepId:string;title:string};outgoing?:BrowserOutgoing;providerPending?:BrowserOutgoing;providerFailure?:BrowserOutgoing;providerRetryAt?:string;reply?:BrowserReceipt};
type Bindings=Partial<Record<BrowserRole,{url:string;recipient:string}>>;
type Config={tokenHash?:string;pairExpires?:number;extensionId?:string;paused?:boolean;manualUntil?:number;transport?:"ego"|"extension";egoSpaceId?:number;egoSpaceName?:string;pokeReplies?:boolean;bindings:Bindings;priorEgoBindings?:Bindings};
type Ready={ready:boolean;detail:string;url:string;at:number};
type PokeProbe={id:string;at:number;collect:boolean;existingOnly?:true};
type Client={socket:WebSocket;extensionId:string;hash:string;roles:Partial<Record<BrowserRole,Ready>>;seen:number;pokeReadyAt?:number;pokeProbe?:PokeProbe;nextPokeAt?:number;nextIdlePokeAt?:number};
type Runtime={server:WebSocketServer;clients:Set<Client>;port:number;error?:string;timer:NodeJS.Timeout};
const host=globalThis as typeof globalThis & {hubBrowserBridges?:Map<string,Runtime>};
const roles:BrowserRole[]=["Dot","Instinct"];
const uuid=(v:unknown):v is string=>typeof v==="string"&&/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(v);
const hash=(value:string)=>createHash("sha256").update(value).digest("hex");
const norm=(value:string)=>value.replace(/\s+/g," ").trim();
function read<T>(dir:string,file:string,fallback:T):T {return readLocalJson(join(dir,file),fallback);}
export const browserConfig=(dir:string)=>read<Config>(dir,"browser-bridge.json",{bindings:{}});
export const browserAutomationHeld=(dir:string,now=Date.now())=>(browserConfig(dir).manualUntil||0)>now;
export function holdBrowserAutomation(dir:string,hold:boolean){
 const config=browserConfig(dir);
 if(hold)config.manualUntil=Date.now()+120000;else delete config.manualUntil;
 writeTeamJson(dir,"browser-bridge.json",config);
}
export const browserJobs=(dir:string)=>read<BrowserJob[]>(dir,"browser-jobs.json",[]);
export function browserTarget(role:BrowserRole,value:unknown) {
 if(typeof value!=="string")return false;
 if(role==="Dot")return /^https:\/\/chatgpt\.com\/dots\/[a-z0-9~-]+$/i.test(value);
 return value==="https://web.whatsapp.com/";
}
export const browserConfigured=(dir:string,role:string)=>{const config=browserConfig(dir);return roles.includes(role as BrowserRole)&&!!config.bindings[role as BrowserRole]&&(config.transport==="ego"?!!config.egoSpaceId:!!config.tokenHash);};
export function bindEgoBrowser(dir:string,spaceId:number,bindings:Config["bindings"],spaceName?:string){const selected=Object.keys(bindings) as BrowserRole[];if(!Number.isSafeInteger(spaceId)||spaceId<1||!selected.length||selected.some(role=>!roles.includes(role)||!browserTarget(role,bindings[role]?.url)||bindings[role]?.recipient!==role))throw Error("실제 ego 작업공간과 대화를 확인하세요.");writeTeamJson(dir,"browser-bridge.json",{transport:"ego",egoSpaceId:spaceId,egoSpaceName:spaceName,bindings,paused:false} satisfies Config);for(const client of host.hubBrowserBridges?.get(dir)?.clients||[])client.socket.close(1000,"Transport changed");}
export function pairBrowser(dir:string) {
 const token=randomBytes(32).toString("base64url");
 const previous=browserConfig(dir);
 const priorEgoBindings=process.env.AGENT_HUB_MIGRATE_EGO_JOBS==="1"
   ? previous.priorEgoBindings || (previous.transport==="ego" ? previous.bindings : undefined)
   : undefined;
 writeTeamJson(dir,"browser-bridge.json",{tokenHash:hash(token),pairExpires:Date.now()+300000,
   bindings:previous.bindings,paused:priorEgoBindings ? previous.paused : false,priorEgoBindings} satisfies Config);
 for(const client of host.hubBrowserBridges?.get(dir)?.clients||[])client.socket.close(1000,"Pairing changed");
 return {token,expiresAt:new Date(Date.now()+300000).toISOString()};
}
export function authorizeBrowser(dir:string,token:unknown,extensionId:unknown) {
 const config=browserConfig(dir);
 if(typeof token!=="string"||!/^[A-Za-z0-9_-]{43}$/.test(token)||typeof extensionId!=="string"||!/^[a-p]{32}$/.test(extensionId)||!config.tokenHash||!/^[a-f\d]{64}$/.test(config.tokenHash))return;
 if(!timingSafeEqual(Buffer.from(config.tokenHash,"hex"),Buffer.from(hash(token),"hex")))return;
 if(config.extensionId&&config.extensionId!==extensionId)return;
 if(!config.extensionId&&(config.pairExpires??0)<Date.now())return;
 if(!config.extensionId)writeTeamJson(dir,"browser-bridge.json",{...config,extensionId,pairExpires:undefined});
 return config.tokenHash;
}
export function configureBrowser(dir:string,action:"pause"|"resume"|"disconnect") {
 const config=browserConfig(dir);
 writeTeamJson(dir,"browser-bridge.json",action==="disconnect"?{bindings:{}}:{...config,paused:action==="pause"});
 if(action==="disconnect")for(const client of host.hubBrowserBridges?.get(dir)?.clients||[])client.socket.close(1000,"Disconnected by owner");
}
export function bindBrowser(dir:string,role:unknown,url:unknown,recipient:unknown) {
 if(!roles.includes(role as BrowserRole)||!browserTarget(role as BrowserRole,url)||recipient!==role)throw Error("지정한 실제 Dot 또는 Instinct 대화만 연결할 수 있습니다.");
 const config=browserConfig(dir),bindingRole=role as BrowserRole;
 const prior=config.priorEgoBindings?.[bindingRole];
 if(process.env.AGENT_HUB_MIGRATE_EGO_JOBS==="1"&&config.extensionId&&config.transport!=="ego"&&
    prior&&prior.url===url&&prior.recipient===recipient){
   migrateBoundEgoJobs(dir,bindingRole,prior.url);
   delete config.priorEgoBindings![bindingRole];
   if(!Object.keys(config.priorEgoBindings!).length)delete config.priorEgoBindings;
 }
 config.bindings[bindingRole]={url:url as string,recipient:bindingRole};
 writeTeamJson(dir,"browser-bridge.json",config);
}

function migrateBoundEgoJobs(dir:string,role:BrowserRole,url:string) {
 const jobs=browserJobs(dir),runs=new Map(readRuns(dir).map(run=>[run.id,run]));
 let changed=false;
 for(const job of jobs){
   if(job.driver!=="ego"||job.role!==role||job.target!==url||job.reply||
      job.state==="reply"||job.state==="attention")continue;
   const run=runs.get(job.origin.runId);
   const step=run?.stages.find(step=>step.id===job.origin.stepId&&step.browserJobId===job.id&&step.role===role);
   if(run?.mode!=="connected"||!step||step.status==="done")continue;
   job.driver="extension";
   if(job.state==="sending"||job.outgoing||job.providerPending)job.state=job.outgoing?"sent":"uncertain";
   else if(job.state==="claimed"||job.state==="prepared"){
     job.state="attention";
     job.detail="이전 호스트에 준비한 초안이 있습니다. 새 브라우저의 실제 대화에서 초안과 발송 여부를 확인하세요.";
   }
   changed=true;
 }
 if(changed)writeTeamJson(dir,"browser-jobs.json",jobs);
}
export function queueBrowserJob(dir:string,job:Pick<BrowserJob,"id"|"role"|"body"|"origin">) {
 const direct=job.origin.runId.startsWith("bus:") && job.origin.stepId===job.id &&
   busMaySend(dir,job.origin.runId,job.id,{role:job.role,body:job.body});
 if(!uuid(job.id)||(!uuid(job.origin.runId)&&!direct)||!uuid(job.origin.stepId)||!roles.includes(job.role)||!job.body.trim()||job.body.length>40000)throw Error("브라우저 요청 번호와 내용을 확인하세요.");
 const jobs=browserJobs(dir),prior=jobs.find(j=>j.id===job.id);
 if(prior){if(prior.role!==job.role||prior.body!==job.body||JSON.stringify(prior.origin)!==JSON.stringify(job.origin))throw Error("이미 사용한 브라우저 요청의 내용이나 수신자를 바꿀 수 없습니다.");return prior;}
 const config=browserConfig(dir),binding=config.bindings[job.role];if(!browserConfigured(dir,job.role)||!binding)throw Error("브라우저 연결에서 실제 대화를 먼저 지정하세요.");
 const created:BrowserJob={...job,driver:config.transport||"extension",target:binding.url,at:new Date().toISOString(),state:"queued"};jobs.push(created);writeTeamJson(dir,"browser-jobs.json",jobs);return created;
}
export function recoverMissingEgoSpace(dir:string){
  const config=browserConfig(dir),jobs=browserJobs(dir),runs=readRuns(dir);
  const message="연결한 ego 작업공간이 없습니다. 같은 작업공간의 대화를 다시 연결하세요.";
  if(config.paused||config.transport!=="ego")return;
  let changed=false;
  for(const job of jobs){
    if(job.driver!=="ego" || job.outgoing || job.reply || config.bindings[job.role]?.url!==job.target)continue;
    const run=runs.find(r=>r.id===job.origin.runId),step=run?.stages.find(s=>s.id===job.origin.stepId);
    if(!run || run.paused || !step || step.browserJobId!==job.id || step.status!=="attention" || step.detail!==message)continue;
    if(job.state!=="queued" && !(job.state==="attention" && job.detail===message))continue;
    // This exact failure precedes draft creation. A sending/uncertain job never enters this path.
    job.state="queued";delete job.detail;step.status="pending";step.nextCheck=0;delete step.detail;changed=true;
  }
  if(changed){writeTeamJson(dir,"browser-jobs.json",jobs);writeTeamJson(dir,runsFile,runs);}
}
function editableJob(dir:string,id:unknown,edit:(job:BrowserJob)=>void) {
 if(!uuid(id))throw Error("브라우저 요청 번호가 필요합니다.");const jobs=browserJobs(dir),job=jobs.find(j=>j.id===id);if(!job)throw Error("브라우저 요청을 찾지 못했습니다.");edit(job);writeTeamJson(dir,"browser-jobs.json",jobs);return job;
}
export function browserMaySend(dir:string,job:BrowserJob) {
 const config=browserConfig(dir);
 if((config.manualUntil||0)>Date.now())return false;
 if(job.origin.runId.startsWith("bus:"))return !config.paused && (job.driver||"extension")===(config.transport||"extension") &&
   config.bindings[job.role]?.url===job.target && busMaySend(dir,job.origin.runId,job.id,{role:job.role,body:job.body});
 const run=readRuns(dir).find(r=>r.id===job.origin.runId);
 if(config.paused||(job.driver||"extension")!==(config.transport||"extension")||config.bindings[job.role]?.url!==job.target||!run||run.paused)return false;
 const step=activeSteps(run).find(s=>s.id===job.origin.stepId);
 if(!step)return false;
 if(step.instinctMailFallback&&["queued","claimed","prepared","sending"].includes(job.state))return false;
 if(contestDeadline(run.contest)<=Date.now()) {
   if(run.contest?.kind==="scan"&&job.state==="queued")return false;
   if(run.contest?.kind==="entry"&&step.roundId!==run.council?.rounds.at(-1)?.id)return false;
 }
 return true;
}
export function claimBrowserJob(dir:string,id:string){return editableJob(dir,id,job=>{if(job.state!=="queued"||!browserMaySend(dir,job))throw Error("현재 요청의 실제 대화 전달이 보류됐습니다.");job.state="claimed";});}
export const egoDraftMismatch = "입력한 원문을 대조하지 못했습니다. 자동 전송하지 않습니다.";
export const browserPhaseMismatch = "실제 전송 근거 또는 현재 전송 단계를 확인하세요. 자동 재전송하지 않습니다.";
export const egoExistingDraft = "기존 초안이 있어 전송을 보류했습니다. 초안을 덮어쓰지 않습니다.";
export const egoSendPreflight = "전송 직전 원문과 보내기 버튼을 확인하지 못했습니다.";
export function deferUninvokedBrowserSend(dir:string,id:string){
 return editableJob(dir,id,job=>{
  if(job.state!=="sending"||job.outgoing||job.providerPending||job.reply)throw Error("이미 호출한 전송은 준비 상태로 되돌리지 않습니다.");
  job.state="prepared";delete job.detail;
 });
}
export function beginBrowserProviderRetry(dir:string,id:string){return editableJob(dir,id,job=>{
 if(job.role!=="Instinct"||!job.providerFailure||job.providerRetryAt||job.outgoing||job.reply||!browserMaySend(dir,job))throw Error("확인한 실패 메시지만 한 번 재시도할 수 있습니다.");
 job.providerRetryAt=new Date().toISOString();
});}
export function deferUninvokedProviderRetry(dir:string,id:string){return editableJob(dir,id,job=>{if(job.reply||job.outgoing||!job.providerFailure)throw Error("재시도 전 상태를 확인하세요.");delete job.providerRetryAt;});}
export function resumeUnsentBrowserDraft(dir:string,id:string){
 return editableJob(dir,id,job=>{
  if(job.outgoing||job.providerPending||job.reply)throw Error("실제 전송 근거가 있어 재전송하지 않습니다.");
  if(job.state==="queued")return;
  if(job.state!=="attention"||job.detail!==egoExistingDraft)throw Error("기존 초안 때문에 발송 전에 멈춘 요청만 이어갈 수 있습니다.");
  job.state="queued";delete job.detail;
 });
}
export const egoDraftCleared = "기존 초안이 비워져 발송 전 요청을 다시 준비합니다.";
export function canRecheckEgoDotDraft(job: BrowserJob) {
  const interruptedDraft = job.state === "attention" &&
    (job.detail === egoDraftMismatch || job.detail === browserPhaseMismatch || job.detail === egoExistingDraft);
  const stoppedBeforeClick = job.state === "uncertain" && (job.preflightStopped === true || job.detail === egoSendPreflight);
  return job.driver === "ego" && job.role === "Dot" && (interruptedDraft || stoppedBeforeClick) &&
    !job.outgoing && !job.providerPending && !job.providerFailure && !job.reply;
}
export function browserMayRecheckEgoDraft(dir: string, job: BrowserJob) {
  if (!canRecheckEgoDotDraft(job)) return false;
  if (job.detail !== egoExistingDraft) return browserMaySend(dir, job);
  const config = browserConfig(dir);
  if (config.paused || config.transport !== "ego" || config.bindings.Dot?.url !== job.target) return false;
  const run = readRuns(dir).find(row => row.id === job.origin.runId);
  const now = Date.now();
  if (!run || run.paused || run.suspension || contestDeadline(run.contest) <= now) return false;
  const current = activeSteps(run).find(step => step.id === job.origin.stepId && step.browserJobId === job.id);
  if (current && !current.quota) return true;
  const round = transportHeldContestRound(run, now);
  return !!round && !round.transportGraceUsed && round.production === true && round.agenda === "work" &&
    roundSteps(run, round).some(step => step.id === job.origin.stepId && step.browserJobId === job.id &&
      step.role === "Dot" && step.status === "attention" && step.detail === egoExistingDraft && !step.quota);
}
export function prepareRecheckedEgoDotDraft(dir: string, id: string, empty: boolean) {
  return editableJob(dir, id, job => {
    if (!browserMayRecheckEgoDraft(dir, job) || empty !== (job.detail === egoExistingDraft))
      throw Error("현재 요청의 초안 재확인이 보류됐습니다.");
    job.state = empty ? "queued" : "prepared";
    job.detail = empty ? egoDraftCleared : undefined;
  });
}
export function browserPhase(dir:string,id:unknown,phase:unknown,proof?:{body?:unknown;messageId?:unknown;url?:unknown},detail?:unknown) {
 return editableJob(dir,id,job=>{
  if(job.state==="reply")return;
  if(phase==="prepared"&&job.state==="claimed"){
    // Preserve the known draft if the round closed while its text was being checked.
    const config=browserConfig(dir);
    if((job.driver||"extension")===(config.transport||"extension")&&config.bindings[job.role]?.url===job.target){job.state="prepared";return;}
  }
  if(phase==="sending"&&job.state==="prepared"&&browserMaySend(dir,job)){job.state="sending";delete job.preflightStopped;return;}
  if((phase==="sent"||(["provider-pending","provider-failed"].includes(String(phase))&&job.role==="Instinct"))&&["sending","sent","uncertain","prepared"].includes(job.state)&&proof&&typeof proof.body==="string"&&proof.body.length<=50000&&typeof proof.messageId==="string"&&proof.messageId.length>0&&proof.messageId.length<=300&&proof.url===job.target){
    const wanted=norm(job.body), actual=norm(proof.body);
    const rendered=job.role==="Dot" ? wanted.split(/(`+[\s\S]*?`+)/).map((s,i)=>i%2?s:s.replace(/(?<!\\)\\~/g,"~")).join("") : wanted;
    const linkPattern = job.role === "Dot" ? dotRenderedLinkPattern(job.body) : undefined;
    if(actual.includes(wanted) || actual.includes(rendered) || (linkPattern && new RegExp(linkPattern).test(actual))){
      const entry = {body:proof.body,messageId:proof.messageId,url:job.target,at:new Date().toISOString()};
      if (phase === "provider-failed") {
        if(job.outgoing&&job.outgoing.messageId!==entry.messageId)throw Error("다른 메시지의 실패로 전송 증거를 바꿀 수 없습니다.");
        job.providerFailure=job.providerFailure?.messageId===entry.messageId?job.providerFailure:{...entry,at:job.outgoing?.at||entry.at};
        delete job.outgoing;delete job.providerPending;job.state="uncertain";
        job.detail=job.providerRetryAt?"WhatsApp 전송 실패 · 동일 메시지 재시도 후에도 확인 필요":"WhatsApp 전송 실패 · 동일 메시지 재시도 대기";
      } else if (phase === "provider-pending") {
        if (job.outgoing && job.outgoing.messageId !== entry.messageId) return;
        job.state = "uncertain";
        job.providerPending = job.providerPending?.messageId === entry.messageId ? job.providerPending : entry;
        delete job.outgoing;
        job.detail = "WhatsApp 전송 대기 · 실제 전송 확인 전";
      } else {
        job.state = "sent";
        job.outgoing = entry;
        if (job.providerPending||job.providerFailure) delete job.detail;
        delete job.providerFailure;
        delete job.providerPending;
      }
      return;
    }
  }
  if((phase==="attention"||phase==="uncertain")&&typeof detail==="string"){
    // Record the pre-click boundary independently of a later observation error.
    if(phase==="uncertain"&&job.state==="sending"&&job.driver==="ego"&&job.role==="Dot"&&detail===egoSendPreflight)
      job.preflightStopped=true;
    // A later read failure does not undo previously matched outgoing evidence.
    job.state=phase==="uncertain"&&job.outgoing ? "sent" : phase;
    job.detail=detail.slice(0,500);
    return;
  }
  throw Error(browserPhaseMismatch);
 });
}
export function browserReceive(dir:string,id:unknown,receipt:unknown) {
 return storeBrowserReceipt(dir,id,receipt,false);
}
export function browserReceiveEgoDotCompletion(dir:string,job:BrowserJob,receipt:unknown) {
 const r=receipt as Partial<BrowserReceipt> | undefined;
 if (typeof r?.body === "string" && matchesEgoDotCompletion(job,r.body))
   return storeBrowserReceipt(dir,job.id,receipt,true);
}
function matchesEgoDotCompletion(job:BrowserJob,body:string) {
 const result=completedPacket(body,job.origin.stepId,job.role,true);
 const lines=result?.split(/\r?\n/).map(line=>line.trim()).filter(Boolean);
 const nonce="request_id: "+job.id;
 return !!lines?.includes(nonce) && lines.some(line=>line!==nonce);
}
function storeBrowserReceipt(dir:string,id:unknown,receipt:unknown,allowEgoCompletion:boolean) {
 return editableJob(dir,id,job=>{
  if(!receipt||typeof receipt!=="object")throw Error("실제 서비스 회신이 필요합니다.");const r=receipt as BrowserReceipt;
  if(r.role!==job.role||r.direction!=="received"||r.url!==job.target||typeof r.body!=="string"||r.body.length>50000||typeof r.messageId!=="string"||!r.messageId||r.messageId.length>300||!new RegExp(`\\brequest_id\\s*:\\s*${job.id}\\b`).test(r.body))throw Error("현재 요청 번호·수신자·대화 원문이 일치하지 않습니다.");
  if(job.state==="reply") {if(job.reply?.messageId===r.messageId&&job.reply.body===r.body)return;throw Error("이미 보관한 실제 회신을 덮어쓸 수 없습니다.");}
  const sent = !!job.outgoing && ["sent","uncertain"].includes(job.state);
  const config = allowEgoCompletion && !sent ? browserConfig(dir) : undefined;
  const done = config?.transport === "ego" && config.bindings.Dot?.url === job.target &&
    job.driver === "ego" && job.role === "Dot" && !job.outgoing && ["sending","uncertain"].includes(job.state)
    && matchesEgoDotCompletion(job,r.body);
  const pending = job.role === "Instinct" && job.state === "uncertain" && job.providerPending;
  if(!sent&&!done&&!pending)throw Error("실제 발신 원문을 확인한 다음 회신을 보관합니다.");
  if (pending) { job.outgoing = { ...pending, at: new Date().toISOString() }; delete job.providerPending; }
  job.reply={role:job.role,direction:"received",url:job.target,body:r.body,messageId:r.messageId,at:new Date().toISOString()};job.state="reply";
  job.detail=sent || pending ? "실제 브라우저 대화의 같은 요청 번호 회신 확인" : "Dot 대화에서 기존 요청 번호와 완료 원문 확인 · 발신 원문은 미확인";
 });
}
export function browserStatus(dir:string,includeJobs=true) {
 const config=browserConfig(dir),runtime=host.hubBrowserBridges?.get(dir),now=Date.now();
 const clients=[...(runtime?.clients||[])].filter(c=>c.socket.readyState===WebSocket.OPEN&&
   c.hash===config.tokenHash&&c.extensionId===config.extensionId&&now-c.seen<45000);
 const common={paused:!!config.paused,bindings:config.bindings,jobs:includeJobs?browserJobs(dir).slice(-50).reverse():[]};
 if(config.transport==="ego"){
   const state=read<{lastSeen?:string;roles:Record<string,{ready:boolean;detail:string;url?:string;checkedAt?:string}>}>(dir,"ego-browser-state.json",{roles:{}});
   const status=roles.map(role=>{
     const check=state.roles[role],url=config.bindings[role]?.url;
     return [role,{ready:!!check?.ready,checkedAt:check?.url===url?check?.checkedAt:undefined,
       detail:check?.detail||"ego 대화를 다시 확인하세요.",url}] as const;
   });
   return {...common,transport:"ego" as const,egoSpaceId:config.egoSpaceId,paired:true,pairing:false,
     connected:!!state.lastSeen&&now-Date.parse(state.lastSeen)<45000,dotUrl:config.bindings.Dot?.url,roles:Object.fromEntries(status)};
 }
 const status=roles.map(role=>{
   const url=config.bindings[role]?.url;
   const check=clients.map(client=>client.roles[role]).find(item=>item&&item.url===url);
   return [role,{ready:!!check?.ready&&now-check.at<45000,checkedAt:check?new Date(check.at).toISOString():undefined,
     detail:check?.detail||"브라우저 확장에서 대화를 지정하세요.",url}] as const;
 });
 return {...common,transport:undefined,egoSpaceId:undefined,paired:!!config.extensionId,pairing:!!config.tokenHash&&!config.extensionId,connected:clients.length>0,
   port:runtime?.port??Number(process.env.AGENT_HUB_LOCAL_PORT||39217)+2,error:runtime?.error,
   dotUrl:config.bindings.Dot?.url||readDotChatUrl(dir),roles:Object.fromEntries(status)};
}
function pokeReaderEnabled(dir:string,config:Config) {
  if(!config.pokeReplies||config.transport==="ego")return false;
  try{return messengerState(dir,"Poke").enabled;}
  catch{return false;}
}
export function browserPokePrivateState(dir:string,now=Date.now()) {
  const config=browserConfig(dir);
  const configured=pokeReaderEnabled(dir,config);
  if(config.paused||!configured)return {configured,ready:false};
  const ready=[...(host.hubBrowserBridges?.get(dir)?.clients||[])].some(client=>
    client.socket.readyState===WebSocket.OPEN&&client.hash===config.tokenHash&&client.extensionId===config.extensionId&&
    now-client.seen<45_000&&client.pokeReadyAt!==undefined&&now-client.pokeReadyAt<45_000);
  return {configured,ready};
}
function nextPokeProbe(dir:string,client:Client,config:Config,now:number) {
  if((client.nextPokeAt??0)>now||(client.pokeProbe&&now-client.pokeProbe.at<15_000)||
      !pokeReaderEnabled(dir,config))return;
  client.nextPokeAt=now+5000;
  const runs=readRuns(dir);
  const collect=runs.some(run=>waitingPokeReceiptSteps(run,now).some(step=>step.pokeDelivery&&step.pokeDelivery!=="rejected")) || pendingBusReplies(dir,"Poke");
  const ballot=!config.paused&&runs.some(run=>contestDeadline(run.contest)>now&&pendingPokeBallot(run));
  const idle=!collect&&!ballot&&!config.paused&&process.env.AGENT_HUB_BROWSER_RESTORE_TABS==="1"&&(client.nextIdlePokeAt??0)<=now;
  if(!collect&&!ballot&&!idle)return;
  if(idle)client.nextIdlePokeAt=now+30000;
  const probe:PokeProbe={id:randomUUID(),at:now,collect,...(idle?{existingOnly:true}:{})};
  client.pokeProbe=probe;
  return probe;
}
function isPokeBubble(value:unknown):value is PokeTelegramBubble {
  if(!value||typeof value!=="object")return false;
  const row=value as Partial<PokeTelegramBubble>;
  return typeof row.id==="string"&&row.id.length<=32&&typeof row.at==="string"&&row.at.length<=32&&
    typeof row.body==="string"&&row.body.length<=85_000&&typeof row.incoming==="boolean"&&(row.incoming||!row.body);
}
function acceptPokeObservation(dir:string,client:Client,config:Config,input:{probeId?:string;ready?:boolean;url?:string;bubbles?:unknown},now:number) {
  const probe=client.pokeProbe;
  if(!probe||probe.id!==input.probeId||now-probe.at>=15_000||!pokeReaderEnabled(dir,config))
    throw Error("현재 Poke 답장 확인 요청을 다시 확인하세요.");
  delete client.pokeProbe;
  delete client.pokeReadyAt;
  if(input.ready!==true)return;
  if(input.url!==pokeTelegramWeb)throw Error("지정한 Poke 개인 Telegram 대화만 읽을 수 있습니다.");
  if(probe.collect){
    if(!Array.isArray(input.bubbles)||input.bubbles.length>120||!input.bubbles.every(isPokeBubble))
      throw Error("Poke 답장의 메시지 경계를 확인하세요.");
    const waiting=readRuns(dir).flatMap(run=>waitingPokeReceiptSteps(run,now))
      .filter(step=>step.pokeDelivery&&step.pokeDelivery!=="rejected");
    const bus=readBus(dir), sessions=new Set(bus.sessions.filter(s=>s.active).map(s=>s.id));
    const verified=assemblePokeTelegramReplies(input.bubbles).filter(row=>
      waiting.some(step=>projectMessengerReply(step,[row])) || bus.messages.some(m=>sessions.has(m.sessionId)&&m.to==="Poke"&&m.attemptAt&&
        Date.parse(row.at)>=Date.parse(m.attemptAt)-5000 && replyPacket(row.body,m.id,"Poke")));
    if(verified.length)recordPokeWebReplies(dir,pokeTelegramWeb,verified);
  }
  client.pokeReadyAt=now;
}
const observingBrowserState=(job:BrowserJob)=>["sending","sent","uncertain"].includes(job.state);
export function selectExtensionJob(jobs:BrowserJob[], canSend:(job:BrowserJob)=>boolean,
  lastObserved:ReadonlyMap<string,number>, preferObservation:boolean, scanRuns?:ReadonlySet<string>) {
  const draft=jobs.find(job=>["prepared","claimed"].includes(job.state)&&canSend(job));
  if(draft)return draft;
  const queued=jobs.filter(job=>job.state==="queued"&&canSend(job));
  const scan=queued.find(job=>scanRuns?.has(job.origin.runId));
  if(scan)return scan;
  const observation=jobs.filter(observingBrowserState).sort((a,b)=>(lastObserved.get(a.id)??0)-(lastObserved.get(b.id)??0))[0];
  return preferObservation ? observation||queued[0] : queued[0]||observation;
}

export function startBrowserBridge(dir:string) {
 const registry=host.hubBrowserBridges??=new Map();if(registry.has(dir))return;
 const port=Number(process.env.AGENT_HUB_LOCAL_PORT||39217)+2;if(!Number.isInteger(port)||port<1024||port>65535)return;
 const clients=new Set<Client>(),server=new WebSocketServer({host:"127.0.0.1",port,path:"/agent-hub-browser",maxPayload:100000,verifyClient:(info:{origin:string})=>/^chrome-extension:\/\/[a-p]{32}$/.test(info.origin)});
 const send=(socket:WebSocket,value:object)=>{if(socket.readyState===WebSocket.OPEN)socket.send(JSON.stringify(value));};
 const lastObserved=new Map<string,number>(),preferObservation=new Set<BrowserRole>();
 const runtime:Runtime={server,clients,port,timer:setInterval(()=>{
  if(!clients.size)return;
  if(browserAutomationHeld(dir))return;
  const jobs=browserJobs(dir).filter(job=>job.driver!=="ego");
  const awaiting=new Set(jobs.filter(observingBrowserState).map(job=>job.id));
  for(const id of lastObserved.keys())if(!awaiting.has(id))lastObserved.delete(id);
  for(const client of clients){const config=browserConfig(dir);if(config.tokenHash!==client.hash||config.extensionId!==client.extensionId||Date.now()-client.seen>45000){client.socket.close();continue;}
   send(client.socket,{type:"ping",at:Date.now(),paused:!!config.paused});
   try{
     const poke=nextPokeProbe(dir,client,config,Date.now());
     if(poke)send(client.socket,{type:"poke-read",id:poke.id,collect:poke.collect,existingOnly:poke.existingOnly});
   }catch{
     delete client.pokeReadyAt;
     client.nextPokeAt=Date.now()+15_000;
   }
   for(const role of roles){const ready=client.roles[role];if(!ready?.ready||Date.now()-ready.at>45000||ready.url!==config.bindings[role]?.url)continue;
    const candidates=jobs.filter(job=>job.role===role&&job.target===ready.url);
    const scanRuns = role === "Instinct" ? new Set(readRuns(dir).filter(run => run.contest?.kind === "scan" &&
      contestDeadline(run.contest) > Date.now()).map(run => run.id)) : undefined;
    const job=selectExtensionJob(candidates,job=>browserMaySend(dir,job),lastObserved,preferObservation.has(role),scanRuns);
    if(!job)continue;
    if(observingBrowserState(job)){
      lastObserved.set(job.id,Date.now());
      preferObservation.delete(role);
    }else preferObservation.add(role);
    if(job.state==="queued")editableJob(dir,job.id,j=>{j.state="claimed";});
    const outgoingLinkPattern = job.role === "Dot" ? dotRenderedLinkPattern(job.body) : undefined;
    send(client.socket,{type:"job",job:{...job,outgoingLinkPattern,state:job.state==="queued"?"claimed":job.state}});
   }
  }
 },2000)};runtime.timer.unref();registry.set(dir,runtime);
 server.on("error",error=>{runtime.error=error.message.slice(0,200);});
 server.on("connection",(socket,request)=>{
  let client:Client|undefined;const timer=setTimeout(()=>{if(!client)socket.close();},5000);timer.unref();
  socket.on("close",()=>{clearTimeout(timer);if(client)clients.delete(client);});
  socket.on("message",data=>{let input:any;try{input=JSON.parse(data.toString());if(!client){const extensionId=request.headers.origin?.replace("chrome-extension://","");const tokenHash=authorizeBrowser(dir,input.token,extensionId);if(input.type!=="auth"||!tokenHash)throw Error("확장 연결 키를 다시 확인하세요.");
    for(const prior of clients)if(prior.extensionId===extensionId)prior.socket.close();client={socket,extensionId:extensionId!,hash:tokenHash,roles:{},seen:Date.now()};clients.add(client);clearTimeout(timer);
    const config=browserConfig(dir);
    const startupTabs=process.env.AGENT_HUB_BROWSER_RESTORE_TABS==="1"&&!config.paused&&config.transport!=="ego"
      ? {Dot:config.bindings.Dot?.url,Instinct:config.bindings.Instinct?.url,
        instinctContact:config.bindings.Instinct?.recipient==="Instinct"?readInstinctUrl(dir):undefined,
        Poke:pokeReaderEnabled(dir,config)?pokeTelegramWeb:undefined}
      : undefined;
    send(socket,{type:"authenticated",bindings:config.bindings,startupTabs});return;}
   const config=browserConfig(dir);
   if(config.tokenHash!==client.hash||config.extensionId!==client.extensionId)throw Error("브라우저 연결이 해제됐습니다.");client.seen=Date.now();
   if(input.type==="pong"){for(const role of roles){const row=input.roles?.[role];if(row&&typeof row.ready==="boolean"&&typeof row.detail==="string"&&typeof row.url==="string")client.roles[role]={ready:row.ready,detail:row.detail.slice(0,300),url:row.url,at:Date.now()};}return;}
   if(input.type==="bind")bindBrowser(dir,input.role,input.url,input.recipient);
   else if(input.type==="bind-poke"){
     if(config.transport==="ego"||input.url!==pokeTelegramWeb)throw Error("실제 Poke 개인 Telegram 탭에서 연결하세요.");
     writeTeamJson(dir,"browser-bridge.json",{...config,pokeReplies:true});
     enablePokeWebReceipts(dir);
     delete client.pokeProbe;delete client.pokeReadyAt;client.nextPokeAt=0;
   }
   else if(input.type==="poke-observation")acceptPokeObservation(dir,client,config,input,Date.now());
   else if(input.type==="phase")browserPhase(dir,input.id,input.phase,input.proof,input.detail);
   else if(input.type==="reply")browserReceive(dir,input.id,input.receipt);
   else throw Error("지원하지 않는 브라우저 연결 동작입니다.");
   send(socket,{type:"ack",requestId:input.requestId});
  }catch(error){send(socket,{type:"error",requestId:input?.requestId,error:(error as Error).message.slice(0,300)});if(!client)socket.close();}});
 });
}

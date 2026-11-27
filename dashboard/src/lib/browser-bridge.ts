import {createHash,randomBytes,randomUUID,timingSafeEqual} from "node:crypto";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {WebSocketServer,WebSocket} from "ws";
import {writeTeamJson,readDotChatUrl} from "./team-feed";
import {readRuns,runsFile} from "./project-store";
import {activeSteps,completedPacket} from "./project-plan";
import {roundSteps,transportHeldContestRound} from "./kirio";
import {dotRenderedLinkPattern} from "./dot-outgoing";
import {contestDeadline} from "./contest-desk";

export type BrowserRole="Dot"|"Instinct";
export type BrowserReceipt={role:BrowserRole;direction:"received";body:string;messageId:string;url:string;at:string};
type BrowserOutgoing = { body: string; messageId: string; url: string; at: string };
export type BrowserJob={id:string;role:BrowserRole;body:string;target:string;at:string;driver?:"ego"|"extension";state:"queued"|"claimed"|"prepared"|"sending"|"sent"|"reply"|"attention"|"uncertain";detail?:string;origin:{runId:string;stepId:string;title:string};outgoing?:BrowserOutgoing;providerPending?:BrowserOutgoing;reply?:BrowserReceipt};
type Config={tokenHash?:string;pairExpires?:number;extensionId?:string;paused?:boolean;transport?:"ego"|"extension";egoSpaceId?:number;egoSpaceName?:string;bindings:Partial<Record<BrowserRole,{url:string;recipient:string}>>};
type Ready={ready:boolean;detail:string;url:string;at:number};
type Client={socket:WebSocket;extensionId:string;hash:string;roles:Partial<Record<BrowserRole,Ready>>;seen:number};
type Runtime={server:WebSocketServer;clients:Set<Client>;port:number;error?:string;timer:NodeJS.Timeout};
const host=globalThis as typeof globalThis & {hubBrowserBridges?:Map<string,Runtime>};
const roles:BrowserRole[]=["Dot","Instinct"];
const uuid=(v:unknown):v is string=>typeof v==="string"&&/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(v);
const hash=(value:string)=>createHash("sha256").update(value).digest("hex");
const norm=(value:string)=>value.replace(/\s+/g," ").trim();
function read<T>(dir:string,file:string,fallback:T):T {try{return JSON.parse(readFileSync(join(dir,file),"utf8"));}catch(error){if((error as NodeJS.ErrnoException).code==="ENOENT")return fallback;throw error;}}
export const browserConfig=(dir:string)=>read<Config>(dir,"browser-bridge.json",{bindings:{}});
export const browserJobs=(dir:string)=>read<BrowserJob[]>(dir,"browser-jobs.json",[]);
export function browserTarget(role:BrowserRole,value:unknown) {
 if(typeof value!=="string")return false;
 if(role==="Dot")return /^https:\/\/chatgpt\.com\/dots\/[a-z0-9~-]+$/i.test(value);
 return value==="https://web.whatsapp.com/";
}
export const browserConfigured=(dir:string,role:string)=>{const config=browserConfig(dir);return roles.includes(role as BrowserRole)&&!!config.bindings[role as BrowserRole]&&(config.transport==="ego"?!!config.egoSpaceId:!!config.tokenHash);};
export function bindEgoBrowser(dir:string,spaceId:number,bindings:Config["bindings"],spaceName?:string){if(!Number.isSafeInteger(spaceId)||spaceId<1||!roles.every(role=>browserTarget(role,bindings[role]?.url)&&bindings[role]?.recipient===role))throw Error("실제 ego 작업공간과 대화를 확인하세요.");writeTeamJson(dir,"browser-bridge.json",{transport:"ego",egoSpaceId:spaceId,egoSpaceName:spaceName,bindings,paused:false} satisfies Config);for(const client of host.hubBrowserBridges?.get(dir)?.clients||[])client.socket.close(1000,"Transport changed");}
export function pairBrowser(dir:string) {
 const token=randomBytes(32).toString("base64url");
 writeTeamJson(dir,"browser-bridge.json",{tokenHash:hash(token),pairExpires:Date.now()+300000,bindings:browserConfig(dir).bindings,paused:false} satisfies Config);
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
 const config=browserConfig(dir);config.bindings[role as BrowserRole]={url:url as string,recipient:role as string};writeTeamJson(dir,"browser-bridge.json",config);
}
export function queueBrowserJob(dir:string,job:Pick<BrowserJob,"id"|"role"|"body"|"origin">) {
 if(!uuid(job.id)||!uuid(job.origin.runId)||!uuid(job.origin.stepId)||!roles.includes(job.role)||!job.body.trim()||job.body.length>40000)throw Error("브라우저 요청 번호와 내용을 확인하세요.");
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
 const config=browserConfig(dir),run=readRuns(dir).find(r=>r.id===job.origin.runId);
 if(config.paused||(job.driver||"extension")!==(config.transport||"extension")||config.bindings[job.role]?.url!==job.target||!run||run.paused)return false;
 const step=activeSteps(run).find(s=>s.id===job.origin.stepId);
 if(!step)return false;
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
export const egoDraftCleared = "기존 초안이 비워져 발송 전 요청을 다시 준비합니다.";
export function canRecheckEgoDotDraft(job: BrowserJob) {
  return job.driver === "ego" && job.role === "Dot" && job.state === "attention" &&
    (job.detail === egoDraftMismatch || job.detail === browserPhaseMismatch || job.detail === egoExistingDraft) &&
    !job.outgoing && !job.reply;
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
  if(phase==="sending"&&job.state==="prepared"&&browserMaySend(dir,job)){job.state="sending";return;}
  if((phase==="sent"||(phase==="provider-pending"&&job.role==="Instinct"))&&["sending","sent","uncertain","prepared"].includes(job.state)&&proof&&typeof proof.body==="string"&&proof.body.length<=50000&&typeof proof.messageId==="string"&&proof.messageId.length>0&&proof.messageId.length<=300&&proof.url===job.target){
    const wanted=norm(job.body), actual=norm(proof.body);
    const rendered=job.role==="Dot" ? wanted.split(/(`+[\s\S]*?`+)/).map((s,i)=>i%2?s:s.replace(/(?<!\\)\\~/g,"~")).join("") : wanted;
    const linkPattern = job.role === "Dot" ? dotRenderedLinkPattern(job.body) : undefined;
    if(actual.includes(wanted) || actual.includes(rendered) || (linkPattern && new RegExp(linkPattern).test(actual))){
      const entry = {body:proof.body,messageId:proof.messageId,url:job.target,at:new Date().toISOString()};
      if (phase === "provider-pending") {
        if (job.outgoing && job.outgoing.messageId !== entry.messageId) return;
        job.state = "uncertain";
        job.providerPending = job.providerPending?.messageId === entry.messageId ? job.providerPending : entry;
        delete job.outgoing;
        job.detail = "WhatsApp 전송 대기 · 실제 전송 확인 전";
      } else {
        job.state = "sent";
        job.outgoing = entry;
        if (job.providerPending) delete job.detail;
        delete job.providerPending;
      }
      return;
    }
  }
  if((phase==="attention"||phase==="uncertain")&&typeof detail==="string"){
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
export function browserStatus(dir:string) {
 const config=browserConfig(dir),runtime=host.hubBrowserBridges?.get(dir),clients=[...(runtime?.clients||[])].filter(c=>Date.now()-c.seen<45000);
 if(config.transport==="ego"){const state=read<{lastSeen?:string;roles:Record<string,{ready:boolean;detail:string;url?:string}>}>(dir,"ego-browser-state.json",{roles:{}});return{transport:"ego",egoSpaceId:config.egoSpaceId,paired:true,pairing:false,paused:!!config.paused,connected:!!state.lastSeen&&Date.now()-Date.parse(state.lastSeen)<45000,bindings:config.bindings,dotUrl:config.bindings.Dot?.url,roles:Object.fromEntries(roles.map(role=>[role,{ready:!!state.roles[role]?.ready,detail:state.roles[role]?.detail||"ego 대화를 다시 확인하세요.",url:config.bindings[role]?.url}])),jobs:browserJobs(dir).slice(-50).reverse()};}
 return {paired:!!config.extensionId,pairing:!!config.tokenHash&&!config.extensionId,paused:!!config.paused,connected:clients.length>0,port:runtime?.port??Number(process.env.AGENT_HUB_LOCAL_PORT||39217)+2,error:runtime?.error,dotUrl:config.bindings.Dot?.url||readDotChatUrl(dir),bindings:config.bindings,roles:Object.fromEntries(roles.map(role=>{const ready=clients.map(c=>c.roles[role]).find(Boolean);return [role,{ready:!!ready?.ready&&Date.now()-ready.at<45000,detail:ready?.detail||"브라우저 확장에서 대화를 지정하세요.",url:config.bindings[role]?.url}];})),jobs:browserJobs(dir).slice(-50).reverse()};
}
export function startBrowserBridge(dir:string) {
 const registry=host.hubBrowserBridges??=new Map();if(registry.has(dir))return;
 const port=Number(process.env.AGENT_HUB_LOCAL_PORT||39217)+2;if(!Number.isInteger(port)||port<1024||port>65535)return;
 const clients=new Set<Client>(),server=new WebSocketServer({host:"127.0.0.1",port,path:"/agent-hub-browser",maxPayload:100000,verifyClient:(info:{origin:string})=>/^chrome-extension:\/\/[a-p]{32}$/.test(info.origin)});
 const send=(socket:WebSocket,value:object)=>{if(socket.readyState===WebSocket.OPEN)socket.send(JSON.stringify(value));};
 const runtime:Runtime={server,clients,port,timer:setInterval(()=>{
  for(const client of clients){const config=browserConfig(dir);if(config.tokenHash!==client.hash||config.extensionId!==client.extensionId||Date.now()-client.seen>45000){client.socket.close();continue;}
   send(client.socket,{type:"ping",at:Date.now(),paused:!!config.paused});
   for(const role of roles){const ready=client.roles[role];if(!ready?.ready||Date.now()-ready.at>45000)continue;
    const candidates=browserJobs(dir).filter(j=>j.driver!=="ego"&&j.role===role&&j.state!=="reply"&&j.state!=="attention"&&(j.state!=="queued"||browserMaySend(dir,j)));
    const drafts=candidates.find(j=>["prepared","claimed"].includes(j.state)&&browserMaySend(dir,j));
    const scanRuns = role === "Instinct" ? new Set(readRuns(dir).filter(run => run.contest?.kind === "scan" &&
      contestDeadline(run.contest) > Date.now()).map(run => run.id)) : undefined;
    const scan=candidates.find(j=>j.state==="queued"&&scanRuns?.has(j.origin.runId));
    const job=drafts || scan || candidates[0];
    if(!job||config.bindings[role]?.url!==job.target)continue;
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
    for(const prior of clients)if(prior.extensionId===extensionId)prior.socket.close();client={socket,extensionId:extensionId!,hash:tokenHash,roles:{},seen:Date.now()};clients.add(client);clearTimeout(timer);send(socket,{type:"authenticated",bindings:browserConfig(dir).bindings});return;}
   if(browserConfig(dir).tokenHash!==client.hash)throw Error("브라우저 연결이 해제됐습니다.");client.seen=Date.now();
   if(input.type==="pong"){for(const role of roles){const row=input.roles?.[role];if(row&&typeof row.ready==="boolean"&&typeof row.detail==="string"&&typeof row.url==="string")client.roles[role]={ready:row.ready,detail:row.detail.slice(0,300),url:row.url,at:Date.now()};}return;}
   if(input.type==="bind")bindBrowser(dir,input.role,input.url,input.recipient);
   else if(input.type==="phase")browserPhase(dir,input.id,input.phase,input.proof,input.detail);
   else if(input.type==="reply")browserReceive(dir,input.id,input.receipt);
   else throw Error("지원하지 않는 브라우저 연결 동작입니다.");
   send(socket,{type:"ack",requestId:input.requestId});
  }catch(error){send(socket,{type:"error",requestId:input?.requestId,error:(error as Error).message.slice(0,300)});if(!client)socket.close();}});
 });
}

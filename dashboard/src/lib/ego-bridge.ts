import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {existsSync,readFileSync,mkdirSync,writeFileSync,unlinkSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {randomUUID} from 'node:crypto';
import {egoScript,type EgoInput,type EgoSurface} from './ego-script';
import {browserConfig,browserJobs,browserMaySend,browserPhase,browserReceive,browserReceiveEgoDotCompletion,claimBrowserJob,bindEgoBrowser,recoverMissingEgoSpace,canRecheckEgoDotDraft,browserMayRecheckEgoDraft,prepareRecheckedEgoDotDraft,egoExistingDraft,type BrowserJob,type BrowserRole} from './browser-bridge';
import {writeTeamJson,readDotChatUrl,readInstinctUrl} from './team-feed';
import {recordBrowserObservations} from './conversation-observations';
import {assemblePokeTelegramReplies,recordPokeWebReplies,messengerState,pokeTelegramWeb,type PokeTelegramBubble} from './messenger-replies';
import {readRuns} from './project-store';
import {activeSteps} from './project-plan';
import {waitingPokeReceiptSteps} from './project-messenger';
import {pendingPokeBallot,roundSteps,transportHeldContestRound} from './kirio';
import {contestDeadline} from './contest-desk';
import {busMaySend,pendingBusReplies} from './agent-message-bus';
import {browserAutomationHeld} from './browser-bridge';
import {deferUninvokedBrowserSend} from './browser-bridge';
import {readTeamSelection} from './team-setup';
import {beginBrowserProviderRetry,deferUninvokedProviderRetry} from './browser-bridge';
export class EgoInvocationHeld extends Error {constructor(){super('브라우저 수동 조작 중 · 자동 제어를 잠시 보류합니다.');}}
const execute=promisify(execFile),roles:BrowserRole[]=['Dot','Instinct'];
export type EgoState={lastSeen?:string;roles:Partial<Record<BrowserRole,{ready:boolean;detail:string;url?:string;checkedAt?:string}>>};
export const egoExecutable=()=>join(process.env.USERPROFILE||'','.local','share','ego','active_version_dir','ego-browser.exe');
export function egoState(dir:string):EgoState{try{return JSON.parse(readFileSync(join(dir,'ego-browser-state.json'),'utf8'));}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return{roles:{}};throw error;}}
type OutgoingProof={body:string;messageId:string;url:string};
type EgoResult={error?:string;url?:string;spaceName?:string;roles?:EgoState['roles'];ready?:boolean;draft?:string;draftMatches?:boolean;sendReady?:boolean;outgoing?:OutgoingProof;pending?:OutgoingProof;failed?:OutgoingProof;receipt?:unknown;finished?:boolean;pokeUrl?:string;pokeBubbles?:PokeTelegramBubble[];surface?:EgoSurface};
export async function invokeEgo(dir:string,input:EgoInput):Promise<EgoResult>{
 if(browserAutomationHeld(dir)&&!input.manualControl)throw new EgoInvocationHeld();
 const exe=egoExecutable();if(!existsSync(exe))throw Error('ego(lite)의 초기 설정과 Codex 연결을 먼저 완료하세요.');
 const folder=join(dir,'ego-runtime');mkdirSync(folder,{recursive:true});const stem=join(folder,randomUUID());
 const file=stem+'.mjs', resultFile=stem+'.json';
 const source=readFileSync(resolve(process.cwd(),'..','browser-extension','dom.js'),'utf8');
 const instinctContact=input.bindings.Instinct?.recipient==='Instinct'?readInstinctUrl(dir):undefined;
 writeFileSync(file,egoScript({...input,instinctContact},source,resultFile),'utf8');
 try{
  try{await execute(exe,['nodejs','-e',`await import(${JSON.stringify(pathToFileURL(file).href)})`],{windowsHide:true,timeout:input.action==='poke-ready'?10000:input.action.startsWith('draft-')?14000:25000,maxBuffer:1024*1024});}
  catch(error){if(!existsSync(resultFile))throw Error(input.action==='pointer'
    ? '실제 앱의 화면 조작 결과가 확인되지 않았습니다. 새 화면을 확인해 주세요.'
    : 'ego 응답을 확인하지 못했습니다. 실제 작업공간과 전송 여부를 확인하세요. 자동으로 다시 보내지 않습니다.',{cause:error});}
  const result=JSON.parse(readFileSync(resultFile,'utf8'));if(result.error)throw Error(result.error);
 if(input.role&&Array.isArray(result.visibleMessages))recordBrowserObservations(dir,input.role,result.visibleMessages);
 for(const observation of result.observations||[])if(roles.includes(observation.role)&&Array.isArray(observation.rows))recordBrowserObservations(dir,observation.role,observation.rows);
 return result;
 }finally{for(const path of [file,resultFile]){try{unlinkSync(path);}catch{}}}
}
type PokeConnection = {at:number;spaceId:number;spaceName?:string};
type EgoWorker = {busy:boolean;uiBusy?:boolean;timer:NodeJS.Timeout;owned:boolean;poke?:PokeConnection};
const host=globalThis as typeof globalThis&{egoHubWorkers?:Map<string,EgoWorker>;screenCaptureBusy?:boolean};
function saveEgoChecks(dir:string, observed:EgoState["roles"], bindings:EgoInput["bindings"],retain=true){
 const at=new Date().toISOString();
 const previous=egoState(dir);
 const retained=retain?Object.fromEntries(Object.entries(previous.roles).filter(([role,state])=>state.url===bindings[role as BrowserRole]?.url)):{};
 const roles={...retained,...Object.fromEntries(Object.entries(observed).map(([role,state])=>[
   role,{...state,url:state.url??bindings[role as BrowserRole]?.url,checkedAt:at},
 ]))};
 writeTeamJson(dir,"ego-browser-state.json",{lastSeen:at,roles});
}
// Save each connection independently: a timeout in Dot must not discard an
// already verified Instinct check or stop the remaining bound conversations.
export async function checkEgoConnections(dir:string,input:Omit<EgoInput,'action'|'role'>,invoke:typeof invokeEgo=invokeEgo){
 for(const role of roles){
  const binding=input.bindings[role];if(!binding)continue;
  try{
   const observed=await invoke(dir,{...input,bindings:{[role]:binding},role,action:'check'});
   const check=observed.roles?.[role];
   saveEgoChecks(dir,{[role]:check??{ready:false,detail:'실제 대화 확인 결과가 없습니다.'}},input.bindings);
  }catch(error){
   if(error instanceof EgoInvocationHeld)return;
   saveEgoChecks(dir,{[role]:{ready:false,detail:error instanceof Error?error.message:'실제 대화 확인 실패'}},input.bindings);
  }
 }
}
export const egoTaskBusy=(dir:string)=>Boolean(host.screenCaptureBusy||host.egoHubWorkers?.get(dir)?.busy);
export const egoUiBusy=(dir:string)=>!!host.egoHubWorkers?.get(dir)?.uiBusy;
export function egoPokePrivateReady(dir:string,now=Date.now()){
 const proof=host.egoHubWorkers?.get(dir)?.poke;
 if(!proof||now-proof.at>=60_000)return false;
 const config=browserConfig(dir);
 return !config.paused&&config.transport==='ego'&&config.egoSpaceId===proof.spaceId&&
   config.egoSpaceName===proof.spaceName&&messengerState(dir,'Poke').enabled;
}
export async function connectEgo(dir:string,spaceId:number,invoke:typeof invokeEgo=invokeEgo){
 if(!Number.isSafeInteger(spaceId)||spaceId<1)throw Error('연결할 ego 작업공간을 먼저 선택하세요.');
 const selected=readTeamSelection(dir).filter((role):role is BrowserRole=>roles.includes(role as BrowserRole));
 if(!selected.length)throw Error('명령 실행에서 연결할 Dot 또는 Instinct를 선택하세요.');
 const config=browserConfig(dir),dotUrl=config.bindings.Dot?.url||readDotChatUrl(dir);
 if(selected.includes('Dot')&&!dotUrl)throw Error('기존 개인 Dot 대화 주소를 먼저 연결하세요.');
 const bindings: EgoInput['bindings']={};
 for(const role of selected)bindings[role]={url:role==='Dot'?dotUrl!:'https://web.whatsapp.com/',recipient:role};
 const result=await invoke(dir,{spaceId,action:'check',bindings,allowClaim:true});
 if(!selected.every(role=>result.roles?.[role]?.ready))throw Error(selected.map(role=>`${role}: ${result.roles?.[role]?.detail||'대화 확인 필요'}`).join('\n'));
 const saved={...config.bindings,...bindings};
 const sameSpace=config.transport==='ego'&&config.egoSpaceId===spaceId&&config.egoSpaceName===result.spaceName;
 bindEgoBrowser(dir,spaceId,saved,result.spaceName);recoverMissingEgoSpace(dir);saveEgoChecks(dir,result.roles!,saved,sameSpace);startEgoBridge(dir);return{ok:true};
}
export async function advanceEgoJob(dir:string,id:string,invoke:typeof invokeEgo=invokeEgo){
 const config=browserConfig(dir),job=browserJobs(dir).find(row=>row.id===id);if(!job||job.driver!=='ego'||config.transport!=='ego'||!config.egoSpaceId)return;
 const input={spaceId:config.egoSpaceId,spaceName:config.egoSpaceName,bindings:config.bindings,role:job.role,job};
 if(job.state==='queued'){if(!browserMaySend(dir,job))return;claimBrowserJob(dir,job.id);}
 const current=browserJobs(dir).find(row=>row.id===id)!;
 if (canRecheckEgoDotDraft(current)) {
  if (!browserMayRecheckEgoDraft(dir,current)) return;
  const state = await invoke(dir,{...input,job:current,action:'observe',allowClaim:false});
  const empty=current.detail===egoExistingDraft;
  const ready=empty ? state.draft==="" && state.sendReady===false : state.draftMatches && state.sendReady;
  if (ready && !state.outgoing && !state.receipt) prepareRecheckedEgoDotDraft(dir,id,empty);
  return true;
 }
 let retrying=false;
 try{
  if(current.state==='claimed'){if(!browserMaySend(dir,current))return;const result=await invoke(dir,{...input,job:current,action:'prepare',allowClaim:job.state==='queued'});if(!result.draftMatches)throw Error('실제 입력 원문 확인이 필요합니다.');browserPhase(dir,id,'prepared');return true;}
  const send=current.state==='prepared';
  if(send){if(!browserMaySend(dir,current))return;browserPhase(dir,id,'sending');}
  else if(!awaitingEgoReply(current))return;
  retrying=!send&&!!current.providerFailure&&!current.providerRetryAt&&browserMaySend(dir,current);
  const retryJob=retrying?beginBrowserProviderRetry(dir,id):current;
  const result=await invoke(dir,{...input,job:retryJob,action:send?'send':retrying?'retry-failed':'observe',allowClaim:false});
  if(result.outgoing&&!current.outgoing)browserPhase(dir,id,'sent',result.outgoing);
  if(result.pending)browserPhase(dir,id,'provider-pending',result.pending);
  if(result.failed)browserPhase(dir,id,'provider-failed',result.failed);
  if(result.receipt&&(result.outgoing||current.outgoing||result.pending||current.providerPending))browserReceive(dir,id,result.receipt);
  else if(result.receipt&&current.role==='Dot'&&!send)browserReceiveEgoDotCompletion(dir,current,result.receipt);
  return true;
 }catch(error){const now=browserJobs(dir).find(row=>row.id===id)!;
  if(error instanceof EgoInvocationHeld){
   if(retrying)deferUninvokedProviderRetry(dir,id);
   if(current.state==='prepared'&&now.state==='sending')deferUninvokedBrowserSend(dir,id);
   return false;
  }
  browserPhase(dir,id,['sending','sent','uncertain'].includes(now.state)?'uncertain':'attention',undefined,(error as Error).message);throw error;}
}
const awaitingEgoReply=(job:BrowserJob)=>['sending','sent','uncertain'].includes(job.state);
export function selectEgoJob(jobs:BrowserJob[],role:BrowserRole,currentJobIds:Set<string>,canSend:(job:BrowserJob)=>boolean,
  lastObserved:ReadonlyMap<string,number>=new Map(),preferObservation=false,priorityJobIds:ReadonlySet<string>=new Set(),
  preferBackground=false){
 const candidates=jobs.filter(job=>job.role===role);
 const current=candidates.filter(job=>currentJobIds.has(job.id));
 const draft=candidates.find(job=>['prepared','claimed'].includes(job.state)&&canSend(job));
 if(draft)return draft;
 const direct=current.find(job=>job.origin.runId.startsWith('bus:')&&job.state==='queued'&&canSend(job));
 if(direct)return direct;
 const priority=current.find(job=>job.state==='queued'&&priorityJobIds.has(job.id)&&canSend(job));
 if(priority)return priority;
 const recheck=current.find(job=>canRecheckEgoDotDraft(job)&&canSend(job));
 if(recheck)return recheck;
 const pending=current.find(job=>!awaitingEgoReply(job)&&canSend(job));
 const waiting=candidates.filter(awaitingEgoReply).sort((a,b)=>
  Number(currentJobIds.has(b.id))-Number(currentJobIds.has(a.id)) ||
  (lastObserved.get(a.id)??0)-(lastObserved.get(b.id)??0));
 if(preferBackground){
  const backlog=waiting.find(job=>!currentJobIds.has(job.id));
  if(backlog)return backlog;
 }
 return preferObservation ? waiting[0]||pending : pending||waiting[0];
}
export function startEgoBridge(dir:string){
 if(process.env.AGENT_HUB_OFFLINE_PREVIEW==='1')return;
 const entries=host.egoHubWorkers??=new Map();if(entries.has(dir)||process.platform!=='win32')return;
 const state:EgoWorker={busy:false,owned:false,timer:undefined as unknown as NodeJS.Timeout};
 const lastObserved=new Map<string,number>(),checkAfterSend=new Set<BrowserRole>(),nextBackground=new Map<BrowserRole,number>();
 let nextObservation=0,nextPoke=0,nextIdlePoke=0,nextPokeOpen=0,nextDraftCheck=0,nextInstinctRestore=0;
 async function tick(){
  if(state.busy||host.screenCaptureBusy)return;
  const config=browserConfig(dir);if(config.transport!=='ego'||!config.egoSpaceId||(config.manualUntil||0)>Date.now())return;
  const active=browserJobs(dir).filter(job=>job.driver==='ego'&&(!['reply','attention'].includes(job.state)||
    (Date.now()>=nextDraftCheck&&browserMayRecheckEgoDraft(dir,job))));
  const observing=new Set(active.filter(awaitingEgoReply).map(job=>job.id));
  for(const id of lastObserved.keys())if(!observing.has(id))lastObserved.delete(id);
  const runs=readRuns(dir);
  const now=Date.now();
  const currentRuns=runs.filter(run=>contestDeadline(run.contest)>now);
  const currentJobIds=new Set(currentRuns.flatMap(run=>activeSteps(run).map(step=>step.browserJobId||step.id)));
  for(const job of active)if(job.origin.runId.startsWith('bus:') && busMaySend(dir,job.origin.runId,job.id,{role:job.role,body:job.body}))currentJobIds.add(job.id);
  for(const run of currentRuns){
   const round=transportHeldContestRound(run,now);
   if(!round)continue;
   for(const step of roundSteps(run,round))
    if(step.started&&step.browserJobId&&step.status!=='done'&&!step.quota)currentJobIds.add(step.browserJobId);
  }
  const priorityJobIds=new Set(currentRuns.flatMap(run=>{
   const round=run.council?.rounds.at(-1);
   return activeSteps(run).filter(step=>run.contest?.kind==='scan' ||
    (round?.production && round.agenda==='revise' && round.id===step.roundId && step.role==='Dot')).map(step=>step.browserJobId||step.id);
  }));
  const waitingPoke = currentRuns.some(run=>waitingPokeReceiptSteps(run,now).length > 0) || pendingBusReplies(dir,'Poke');
  const probePoke = !config.paused && !egoPokePrivateReady(dir,now) && currentRuns.some(pendingPokeBallot);
  const urgentPoke=waitingPoke||probePoke;
  const pokePending=(urgentPoke? now>=nextPoke : !config.paused&&now>=nextIdlePoke)&&messengerState(dir,'Poke').enabled;
  if(!active.length&&!pokePending&&Date.now()<nextObservation)return;state.busy=true;
  try{
   if(pokePending&&!host.screenCaptureBusy){
    if(urgentPoke)nextPoke=now+5000;
    nextIdlePoke=now+30_000;
    const restore=urgentPoke&&now>=nextPokeOpen;
    if(restore)nextPokeOpen=now+60_000;
    state.uiBusy=restore;
    try{
     const result=await invokeEgo(dir,{spaceId:config.egoSpaceId,spaceName:config.egoSpaceName,bindings:config.bindings,action:waitingPoke?'poke-replies':'poke-ready',previewUrl:pokeTelegramWeb,allowClaim:false,existingOnly:!restore});
     if(waitingPoke&&result.ready&&result.pokeUrl===pokeTelegramWeb&&Array.isArray(result.pokeBubbles))
      recordPokeWebReplies(dir,result.pokeUrl,assemblePokeTelegramReplies(result.pokeBubbles));
     if(result.ready&&result.pokeUrl===pokeTelegramWeb&&(!waitingPoke||Array.isArray(result.pokeBubbles))){
      state.poke={at:Date.now(),spaceId:config.egoSpaceId,spaceName:config.egoSpaceName};
     }else delete state.poke;
    }catch{
     delete state.poke;
     if(urgentPoke)nextPoke=Date.now()+15000;
    }finally{state.uiBusy=false;}
   }
   if(!active.length || (Date.now()>=nextObservation&&roles.some(role=>egoState(dir).roles[role]?.ready===false))){
    nextObservation=Date.now()+15000;
    try{
     const restoreInstinct=!host.screenCaptureBusy && !config.paused && now>=nextInstinctRestore &&
       active.some(job=>job.role==="Instinct"&&currentJobIds.has(job.id)) && egoState(dir).roles.Instinct?.ready===false;
     if(restoreInstinct)nextInstinctRestore=now+120_000;
     state.uiBusy=restoreInstinct;
     await checkEgoConnections(dir,{spaceId:config.egoSpaceId,spaceName:config.egoSpaceName,bindings:config.bindings,
       allowClaim:false,restoreInstinct});
    }catch{ /* User ownership and delegated manual control remain intact. */ }
    finally{state.uiBusy=false;}
    if(!active.length)return;
   }
   for(const role of roles){
    if(host.screenCaptureBusy||browserAutomationHeld(dir))break;
    const job=selectEgoJob(active,role,currentJobIds,
      job=>canRecheckEgoDotDraft(job)?browserMayRecheckEgoDraft(dir,job):browserMaySend(dir,job),
      lastObserved,checkAfterSend.has(role),priorityJobIds,(nextBackground.get(role)??0)<=Date.now());
    if(!job||(egoState(dir).roles[role]?.ready===false&&!canRecheckEgoDotDraft(job))||(['queued','claimed','prepared'].includes(job.state)&&!browserMaySend(dir,job)))continue;
    if(canRecheckEgoDotDraft(job))nextDraftCheck=Date.now()+30000;
    if(awaitingEgoReply(job)){
      lastObserved.set(job.id,Date.now());checkAfterSend.delete(role);
      if(!currentJobIds.has(job.id))nextBackground.set(role,Date.now()+60_000);
    }
    else checkAfterSend.add(role);
    state.owned=true;
    state.uiBusy=role==="Instinct"||["queued","claimed","prepared"].includes(job.state);
    try{
     let checked=await advanceEgoJob(dir,job.id);
     // Preparation already persisted proof; continue to the separately verified send without an idle timer gap.
     if(!host.screenCaptureBusy&&browserJobs(dir).find(row=>row.id===job.id)?.state==='prepared'){
      state.uiBusy=true;
      checked=(await advanceEgoJob(dir,job.id))||checked;
     }
     if(!checked)continue;
     const prior=egoState(dir),at=new Date().toISOString();
     writeTeamJson(dir,'ego-browser-state.json',{...prior,lastSeen:at,roles:{...prior.roles,[role]:{ready:true,url:job.target,checkedAt:at,detail:'ego 실제 대화 확인 · 요청 직전 다시 대조합니다.'}}});
    }catch(error){
     state.owned=false;
     const prior=egoState(dir);writeTeamJson(dir,'ego-browser-state.json',{...prior,roles:{...prior.roles,[role]:{ready:false,url:job.target,checkedAt:new Date().toISOString(),detail:(error as Error).message}}});
    }finally{state.uiBusy=false;}
   }
   // Keep the existing bound conversations available for read-only collection.
  }finally{state.uiBusy=false;state.busy=false;}
 }
 state.timer=setInterval(()=>void tick().catch(()=>{}),1000);state.timer.unref();entries.set(dir,state);void tick().catch(()=>{});
}

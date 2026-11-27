import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {existsSync,readFileSync,mkdirSync,writeFileSync,unlinkSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {randomUUID} from 'node:crypto';
import {egoScript,type EgoInput} from './ego-script';
import {browserConfig,browserJobs,browserMaySend,browserPhase,browserReceive,claimBrowserJob,bindEgoBrowser,recoverMissingEgoSpace,canRecheckEgoDotDraft,prepareRecheckedEgoDotDraft,type BrowserJob,type BrowserRole} from './browser-bridge';
import {writeTeamJson,readDotChatUrl} from './team-feed';
import {recordBrowserObservations} from './conversation-observations';
import {recordPokeWebReplies,messengerState} from './messenger-replies';
import {readRuns} from './project-store';
import {activeSteps} from './project-plan';
import {contestDeadline} from './contest-desk';
const execute=promisify(execFile),roles:BrowserRole[]=['Dot','Instinct'];
export type EgoState={lastSeen?:string;roles:Partial<Record<BrowserRole,{ready:boolean;detail:string;url?:string}>>};
export const egoExecutable=()=>join(process.env.USERPROFILE||'','.local','share','ego','active_version_dir','ego-browser.exe');
export function egoState(dir:string):EgoState{try{return JSON.parse(readFileSync(join(dir,'ego-browser-state.json'),'utf8'));}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return{roles:{}};throw error;}}
type EgoResult={error?:string;spaceName?:string;roles?:EgoState['roles'];ready?:boolean;draftMatches?:boolean;sendReady?:boolean;outgoing?:{body:string;messageId:string;url:string};receipt?:unknown;finished?:boolean};
export async function invokeEgo(dir:string,input:EgoInput):Promise<EgoResult>{
 const exe=egoExecutable();if(!existsSync(exe))throw Error('ego(lite)의 초기 설정과 Codex 연결을 먼저 완료하세요.');
 const folder=join(dir,'ego-runtime');mkdirSync(folder,{recursive:true});const file=join(folder,randomUUID()+'.mjs');
 const source=readFileSync(resolve(process.cwd(),'..','browser-extension','dom.js'),'utf8');
 writeFileSync(file,egoScript(input,source),'utf8');
 try{let output='';try{const result=await execute(exe,['nodejs','-e',`await import(${JSON.stringify(pathToFileURL(file).href)})`],{windowsHide:true,timeout:25000,maxBuffer:1024*1024});output=String(result.stdout)+'\n'+String(result.stderr);}catch(error){const failed=error as {stdout?:string;stderr?:string};output=String(failed.stdout||'')+'\n'+String(failed.stderr||'');if(!output.includes('AH_EGO_JSON '))throw Error('ego 응답을 확인하지 못했습니다. 실제 작업공간과 전송 여부를 확인하세요. 자동으로 다시 보내지 않습니다.');}
 const line=output.split(/\r?\n/).filter(row=>row.startsWith('AH_EGO_JSON ')).at(-1);if(!line)throw Error('ego 연결 결과를 읽지 못했습니다.');const result=JSON.parse(line.slice(12));if(result.error)throw Error(result.error);
 if(input.role&&Array.isArray(result.visibleMessages))recordBrowserObservations(dir,input.role,result.visibleMessages);
 for(const observation of result.observations||[])if(roles.includes(observation.role)&&Array.isArray(observation.rows))recordBrowserObservations(dir,observation.role,observation.rows);
 return result;
 }finally{try{unlinkSync(file);}catch{}}
}
const host=globalThis as typeof globalThis&{egoHubWorkers?:Map<string,{busy:boolean;timer:NodeJS.Timeout;owned:boolean}>};
export const egoTaskBusy=(dir:string)=>!!host.egoHubWorkers?.get(dir)?.busy;
export async function connectEgo(dir:string,spaceId:number){
 if(!Number.isSafeInteger(spaceId)||spaceId<1)throw Error('연결할 ego 작업공간을 먼저 선택하세요.');
 const config=browserConfig(dir),dotUrl=config.bindings.Dot?.url||readDotChatUrl(dir);if(!dotUrl)throw Error('기존 개인 Dot 대화 주소를 먼저 연결하세요.');
 const bindings={Dot:{url:dotUrl,recipient:'Dot'},Instinct:{url:'https://web.whatsapp.com/',recipient:'Instinct'}};
 const result=await invokeEgo(dir,{spaceId,action:'check',bindings,allowClaim:true});
 if(!roles.every(role=>result.roles?.[role]?.ready))throw Error(roles.map(role=>`${role}: ${result.roles?.[role]?.detail||'대화 확인 필요'}`).join('\n'));
 bindEgoBrowser(dir,spaceId,bindings,result.spaceName);recoverMissingEgoSpace(dir);writeTeamJson(dir,'ego-browser-state.json',{lastSeen:new Date().toISOString(),roles:result.roles});startEgoBridge(dir);return{ok:true};
}
export async function advanceEgoJob(dir:string,id:string,invoke:typeof invokeEgo=invokeEgo){
 const config=browserConfig(dir),job=browserJobs(dir).find(row=>row.id===id);if(!job||job.driver!=='ego'||config.transport!=='ego'||!config.egoSpaceId)return;
 const input={spaceId:config.egoSpaceId,spaceName:config.egoSpaceName,bindings:config.bindings,role:job.role,job};
 if(job.state==='queued'){if(!browserMaySend(dir,job))return;claimBrowserJob(dir,job.id);}
 const current=browserJobs(dir).find(row=>row.id===id)!;
 if (canRecheckEgoDotDraft(current)) {
  if (!browserMaySend(dir,current)) return;
  const state = await invoke(dir,{...input,job:current,action:'observe',allowClaim:false});
  if (state.draftMatches && state.sendReady && !state.outgoing && !state.receipt) prepareRecheckedEgoDotDraft(dir,id);
  return;
 }
 try{
  if(current.state==='claimed'){if(!browserMaySend(dir,current))return;const result=await invoke(dir,{...input,job:current,action:'prepare',allowClaim:job.state==='queued'});if(!result.draftMatches)throw Error('실제 입력 원문 확인이 필요합니다.');browserPhase(dir,id,'prepared');return;}
  const send=current.state==='prepared';
  if(send){if(!browserMaySend(dir,current))return;browserPhase(dir,id,'sending');}
  else if(!awaitingEgoReply(current))return;
  const result=await invoke(dir,{...input,job:current,action:send?'send':'observe',allowClaim:false});
  if(result.outgoing&&!current.outgoing)browserPhase(dir,id,'sent',result.outgoing);
  if(result.receipt&&(result.outgoing||current.outgoing))browserReceive(dir,id,result.receipt);
 }catch(error){const now=browserJobs(dir).find(row=>row.id===id)!;browserPhase(dir,id,['sending','sent','uncertain'].includes(now.state)?'uncertain':'attention',undefined,(error as Error).message);throw error;}
}
const awaitingEgoReply=(job:BrowserJob)=>['sending','sent','uncertain'].includes(job.state);
export function selectEgoJob(jobs:BrowserJob[],role:BrowserRole,currentJobIds:Set<string>,canSend:(job:BrowserJob)=>boolean,
  lastObserved:ReadonlyMap<string,number>=new Map(),preferObservation=false,priorityJobIds:ReadonlySet<string>=new Set()){
 const candidates=jobs.filter(job=>job.role===role);
 const current=candidates.filter(job=>currentJobIds.has(job.id));
 const draft=candidates.find(job=>['prepared','claimed'].includes(job.state)&&canSend(job));
 if(draft)return draft;
 const dailyScan=current.find(job=>job.state==='queued'&&priorityJobIds.has(job.id)&&canSend(job));
 if(dailyScan)return dailyScan;
 const pending=current.find(job=>!awaitingEgoReply(job)&&canSend(job));
 const waiting=candidates.filter(awaitingEgoReply).sort((a,b)=>
  Number(currentJobIds.has(b.id))-Number(currentJobIds.has(a.id)) ||
  (lastObserved.get(a.id)??0)-(lastObserved.get(b.id)??0));
 return preferObservation ? waiting[0]||pending : pending||waiting[0];
}
export function startEgoBridge(dir:string){
 const entries=host.egoHubWorkers??=new Map();if(entries.has(dir)||process.platform!=='win32')return;
 const state={busy:false,owned:false,timer:undefined as unknown as NodeJS.Timeout};
 const lastObserved=new Map<string,number>(),checkAfterSend=new Set<BrowserRole>();
 let nextObservation=0,nextPoke=0,nextDraftCheck=0;
 async function tick(){
  if(state.busy||(globalThis as {screenCaptureBusy?:boolean}).screenCaptureBusy)return;
  const config=browserConfig(dir);if(config.transport!=='ego'||!config.egoSpaceId)return;
  const active=browserJobs(dir).filter(job=>job.driver==='ego'&&(!['reply','attention'].includes(job.state)||
    (Date.now()>=nextDraftCheck&&canRecheckEgoDotDraft(job)&&browserMaySend(dir,job))));
  const observing=new Set(active.filter(awaitingEgoReply).map(job=>job.id));
  for(const id of lastObserved.keys())if(!observing.has(id))lastObserved.delete(id);
  const runs=readRuns(dir);
  const currentRuns=runs.filter(run=>run.contest?.kind!=='scan'||contestDeadline(run.contest)>Date.now());
  const currentJobIds=new Set(currentRuns.flatMap(run=>activeSteps(run).map(step=>step.browserJobId||step.id)));
  const priorityJobIds=new Set(currentRuns.filter(run=>run.contest?.kind==='scan').flatMap(run=>activeSteps(run).map(step=>step.browserJobId||step.id)));
  const pokePending=Date.now()>=nextPoke&&messengerState(dir,'Poke').enabled&&runs.some(r=>!r.paused&&!r.suspension&&r.stages.some(s=>s.role==='Poke'&&s.started&&s.status==='waiting'));
  if(!active.length&&!pokePending&&Date.now()<nextObservation)return;state.busy=true;
  try{
   if(pokePending){
    nextPoke=Date.now()+5000;
    try{const result=await invokeEgo(dir,{spaceId:config.egoSpaceId,spaceName:config.egoSpaceName,bindings:config.bindings,action:'poke-replies',previewUrl:'https://web.telegram.org/k/#@interaction_poke_bot',allowClaim:false}) as {pokeUrl?:string;pokeReplies?:{id:string;body:string;at:string}[]};
      if(result.pokeUrl&&Array.isArray(result.pokeReplies))recordPokeWebReplies(dir,result.pokeUrl,result.pokeReplies);
    }catch{nextPoke=Date.now()+15000;}
   }
   if(!active.length || (Date.now()>=nextObservation&&roles.some(role=>egoState(dir).roles[role]?.ready===false))){
    nextObservation=Date.now()+15000;
    try{
     const observed=await invokeEgo(dir,{spaceId:config.egoSpaceId,spaceName:config.egoSpaceName,bindings:config.bindings,action:"check",allowClaim:false});
     if(observed.roles)writeTeamJson(dir,"ego-browser-state.json",{lastSeen:new Date().toISOString(),roles:observed.roles});
    }catch{ /* User ownership and delegated manual control remain intact. */ }
    if(!active.length)return;
   }
   for(const role of roles){
    const job=selectEgoJob(active,role,currentJobIds,job=>browserMaySend(dir,job),lastObserved,checkAfterSend.has(role),priorityJobIds);
    if(!job||(egoState(dir).roles[role]?.ready===false&&!canRecheckEgoDotDraft(job))||(['queued','claimed','prepared'].includes(job.state)&&!browserMaySend(dir,job)))continue;
    if(canRecheckEgoDotDraft(job))nextDraftCheck=Date.now()+30000;
    if(awaitingEgoReply(job)){lastObserved.set(job.id,Date.now());checkAfterSend.delete(role);}
    else checkAfterSend.add(role);
    state.owned=true;
    try{
     await advanceEgoJob(dir,job.id);
     // Preparation already persisted proof; continue to the separately verified send without an idle timer gap.
     if(browserJobs(dir).find(row=>row.id===job.id)?.state==='prepared')await advanceEgoJob(dir,job.id);
     const prior=egoState(dir);writeTeamJson(dir,'ego-browser-state.json',{...prior,lastSeen:new Date().toISOString(),roles:{...prior.roles,[role]:{ready:true,url:job.target,detail:'ego 실제 대화 확인 · 요청 직전 다시 대조합니다.'}}});
    }catch(error){
     state.owned=false;
     const prior=egoState(dir);writeTeamJson(dir,'ego-browser-state.json',{...prior,roles:{...prior.roles,[role]:{ready:false,detail:(error as Error).message}}});
    }
   }
   // Keep the existing bound conversations available for read-only collection.
  }finally{state.busy=false;}
 }
 state.timer=setInterval(()=>void tick().catch(()=>{}),1000);state.timer.unref();entries.set(dir,state);void tick().catch(()=>{});
}

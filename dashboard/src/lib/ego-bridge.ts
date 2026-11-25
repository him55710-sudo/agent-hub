import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {existsSync,readFileSync,mkdirSync,writeFileSync,unlinkSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {randomUUID} from 'node:crypto';
import {egoScript,type EgoInput} from './ego-script';
import {browserConfig,browserJobs,browserMaySend,browserPhase,browserReceive,claimBrowserJob,bindEgoBrowser,type BrowserRole} from './browser-bridge';
import {writeTeamJson,readDotChatUrl} from './team-feed';
const execute=promisify(execFile),roles:BrowserRole[]=['Dot','Instinct'];
export type EgoState={lastSeen?:string;roles:Partial<Record<BrowserRole,{ready:boolean;detail:string;url?:string}>>};
export const egoExecutable=()=>join(process.env.USERPROFILE||'','.local','share','ego','active_version_dir','ego-browser.exe');
export function egoState(dir:string):EgoState{try{return JSON.parse(readFileSync(join(dir,'ego-browser-state.json'),'utf8'));}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return{roles:{}};throw error;}}
type EgoResult={error?:string;roles?:EgoState['roles'];ready?:boolean;draftMatches?:boolean;outgoing?:{body:string;messageId:string;url:string};receipt?:unknown;finished?:boolean};
export async function invokeEgo(dir:string,input:EgoInput):Promise<EgoResult>{
 const exe=egoExecutable();if(!existsSync(exe))throw Error('ego(lite)의 초기 설정과 Codex 연결을 먼저 완료하세요.');
 const folder=join(dir,'ego-runtime');mkdirSync(folder,{recursive:true});const file=join(folder,randomUUID()+'.mjs');
 const source=readFileSync(resolve(process.cwd(),'..','browser-extension','dom.js'),'utf8');
 writeFileSync(file,egoScript(input,source),'utf8');
 try{let output='';try{const result=await execute(exe,['nodejs','-e',`await import(${JSON.stringify(pathToFileURL(file).href)})`],{windowsHide:true,timeout:25000,maxBuffer:1024*1024});output=String(result.stdout)+'\n'+String(result.stderr);}catch(error){const failed=error as {stdout?:string;stderr?:string};output=String(failed.stdout||'')+'\n'+String(failed.stderr||'');if(!output.includes('AH_EGO_JSON '))throw Error('ego 응답을 확인하지 못했습니다. 실제 작업공간과 전송 여부를 확인하세요. 자동으로 다시 보내지 않습니다.');}
 const line=output.split(/\r?\n/).filter(row=>row.startsWith('AH_EGO_JSON ')).at(-1);if(!line)throw Error('ego 연결 결과를 읽지 못했습니다.');const result=JSON.parse(line.slice(12));if(result.error)throw Error(result.error);return result;
 }finally{try{unlinkSync(file);}catch{}}
}
const host=globalThis as typeof globalThis&{egoHubWorkers?:Map<string,{busy:boolean;timer:NodeJS.Timeout;owned:boolean}>};
export async function connectEgo(dir:string,spaceId:number){
 if(!Number.isSafeInteger(spaceId)||spaceId<1)throw Error('연결할 ego 작업공간을 먼저 선택하세요.');
 const config=browserConfig(dir),dotUrl=config.bindings.Dot?.url||readDotChatUrl(dir);if(!dotUrl)throw Error('기존 개인 Dot 대화 주소를 먼저 연결하세요.');
 const bindings={Dot:{url:dotUrl,recipient:'Dot'},Instinct:{url:'https://web.whatsapp.com/',recipient:'Instinct'}};
 const result=await invokeEgo(dir,{spaceId,action:'check',bindings,allowClaim:true});
 if(!roles.every(role=>result.roles?.[role]?.ready))throw Error(roles.map(role=>`${role}: ${result.roles?.[role]?.detail||'대화 확인 필요'}`).join('\n'));
 bindEgoBrowser(dir,spaceId,bindings);writeTeamJson(dir,'ego-browser-state.json',{lastSeen:new Date().toISOString(),roles:result.roles});startEgoBridge(dir);return{ok:true};
}
export async function advanceEgoJob(dir:string,id:string,invoke:typeof invokeEgo=invokeEgo){
 const config=browserConfig(dir),job=browserJobs(dir).find(row=>row.id===id);if(!job||job.driver!=='ego'||config.transport!=='ego'||!config.egoSpaceId)return;
 const input={spaceId:config.egoSpaceId,bindings:config.bindings,role:job.role,job};
 if(job.state==='queued'){if(!browserMaySend(dir,job))return;claimBrowserJob(dir,job.id);}
 const current=browserJobs(dir).find(row=>row.id===id)!;
 try{
  if(current.state==='claimed'){if(!browserMaySend(dir,current))return;const result=await invoke(dir,{...input,job:current,action:'prepare',allowClaim:job.state==='queued'});if(!result.draftMatches)throw Error('실제 입력 원문 확인이 필요합니다.');browserPhase(dir,id,'prepared');return;}
  if(current.state==='prepared'){if(!browserMaySend(dir,current))return;browserPhase(dir,id,'sending');await invoke(dir,{...input,job:current,action:'send',allowClaim:false});return;}
  if(['sending','sent','uncertain'].includes(current.state)){const result=await invoke(dir,{...input,job:current,action:'observe',allowClaim:false});if(result.outgoing)browserPhase(dir,id,'sent',result.outgoing);if(result.receipt)browserReceive(dir,id,result.receipt);}
 }catch(error){const now=browserJobs(dir).find(row=>row.id===id)!;browserPhase(dir,id,['sending','sent','uncertain'].includes(now.state)?'uncertain':'attention',undefined,(error as Error).message);throw error;}
}
export function startEgoBridge(dir:string){
 const entries=host.egoHubWorkers??=new Map();if(entries.has(dir)||process.platform!=='win32')return;
 const state={busy:false,owned:false,timer:undefined as unknown as NodeJS.Timeout};
 async function tick(){
  if(state.busy)return;
  const config=browserConfig(dir);if(config.transport!=='ego'||!config.egoSpaceId)return;
  const active=browserJobs(dir).filter(job=>job.driver==='ego'&&!['reply','attention'].includes(job.state));
  if(!active.length&&!state.owned)return;state.busy=true;
  try{
   for(const role of roles){
    const job=active.find(row=>row.role===role);
    if(!job||egoState(dir).roles[role]?.ready===false||(['queued','claimed','prepared'].includes(job.state)&&!browserMaySend(dir,job)))continue;
    state.owned=true;
    try{
     await advanceEgoJob(dir,job.id);
     const prior=egoState(dir);writeTeamJson(dir,'ego-browser-state.json',{...prior,lastSeen:new Date().toISOString(),roles:{...prior.roles,[role]:{ready:true,url:job.target,detail:'ego 실제 대화 확인 · 요청 직전 다시 대조합니다.'}}});
    }catch(error){
     state.owned=false;
     const prior=egoState(dir);writeTeamJson(dir,'ego-browser-state.json',{...prior,roles:{...prior.roles,[role]:{ready:false,detail:(error as Error).message}}});
    }
   }
   const remaining=browserJobs(dir).some(job=>job.driver==='ego'&&!['reply','attention'].includes(job.state));
   if(state.owned&&!remaining){await invokeEgo(dir,{spaceId:config.egoSpaceId,bindings:config.bindings,action:'finish',allowClaim:false}).catch(()=>{});state.owned=false;}
  }finally{state.busy=false;}
 }
 state.timer=setInterval(()=>void tick().catch(()=>{}),4000);state.timer.unref();entries.set(dir,state);void tick().catch(()=>{});
}

import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {existsSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {readLocalJson} from './local-json';
import {writeTeamJson} from './team-feed';
import {busMaySend,busWireMessage,replyPacket,type BusMessage,type BusSession,type BusReceipt} from './agent-message-bus';

type Binding={enabled:boolean;target:string};
type Job={id:string;sessionId:string;body:string;target:string;at:string;state:'preparing'|'prepared'|'sending'|'delivered'|'uncertain'|'reply';receipt?:BusReceipt;recoveredDraft?:{raw:string;at:string;hash:string}};
type Snapshot={ready:boolean;target:string;draft:string;recoverableEncoding?:boolean;prepared:boolean;outgoing:boolean;rows:{name:string;text:string|null}[]};
export const cueDesktopBinding=(dir:string)=>readLocalJson<Binding|undefined>(join(dir,'cue-desktop.json'),undefined);
const jobs=(dir:string)=>readLocalJson<Job[]>(join(dir,'cue-desktop-jobs.json'),[]);
const save=(dir:string,job:Job)=>{const list=jobs(dir),at=list.findIndex(x=>x.id===job.id);if(at<0)list.push(job);else list[at]=job;writeTeamJson(dir,'cue-desktop-jobs.json',list);};
export const cueDesktopEnabled=(dir:string)=>process.platform==='win32'&&cueDesktopBinding(dir)?.enabled===true;
async function invoke(target:string,action:'inspect'|'prepare'|'send'|'discover',id?:string,body?:string):Promise<Snapshot>{
 const exe=resolve(process.cwd(),'../scripts/windows/CueDesktopBridge.exe');
 if(!existsSync(exe))throw Error('Cue Windows 연결 도구가 설치되지 않았습니다.');
 return new Promise((ok,fail)=>{const child=spawn(exe,[],{windowsHide:true,stdio:['pipe','pipe','pipe']});let out='',err='';
  const timer=setTimeout(()=>{child.kill();fail(Error('Cue Windows 확인 시간 초과 · 발송 여부를 재확인합니다.'));},20000);
  child.stdout.on('data',b=>{out+=b;if(out.length>1000000)child.kill();});child.stderr.on('data',b=>{err+=b;});
  child.on('error',e=>{clearTimeout(timer);fail(e);});child.on('close',code=>{clearTimeout(timer);if(code!==0)return fail(Error(err||'Cue Windows 연결을 확인하세요.'));try{ok(JSON.parse(out));}catch(e){fail(e);}});
  child.stdin.on('error',()=>{});child.stdin.end(JSON.stringify({target,action,id,body}));
 });
}
export function cueDesktopConnection(dir:string){
 const binding=cueDesktopBinding(dir);
 return {available:process.platform==='win32'&&existsSync(resolve(process.cwd(),'../scripts/windows/CueDesktopBridge.exe')),
   enabled:cueDesktopEnabled(dir),target:binding?.target};
}
export async function connectCueDesktop(dir:string,discover:()=>Promise<{ready:boolean;target:string}>=()=>invoke('','discover')){
 if(process.platform!=='win32')throw Error('Cue Windows 연결은 Windows 실행 호스트에서 사용할 수 있습니다.');
 let current:{ready:boolean;target:string};
 try{current=await discover();}catch(error){throw Error('Cue 앱을 하나 열고 로그인한 에이전트 대화의 입력 화면을 확인한 뒤 다시 연결해 주세요.',{cause:error});}
 if(!current.ready||!/^cue:\/\/desktop\/app\/agents\/[A-Za-z0-9_-]{8,80}$/.test(current.target))
  throw Error('Cue 앱에 로그인한 뒤 실제 에이전트 대화를 열어 주세요.');
 const previous=cueDesktopBinding(dir);
 if(previous?.target&&previous.target!==current.target&&jobs(dir).some(job=>job.target===previous.target&&job.state!=='reply'))
  throw Error('기존 Cue 대화의 발송·회신을 확인한 뒤 다른 대화를 연결하세요.');
 writeTeamJson(dir,'cue-desktop.json',{enabled:true,target:current.target});
 return {ok:true,...cueDesktopConnection(dir)};
}
let pending:Promise<unknown>=Promise.resolve();
async function locked<T>(action:()=>Promise<T>){const current=pending.catch(()=>{}).then(action);pending=current;return current;}
export function cueDesktopHealth(dir:string){return cueDesktopEnabled(dir)?{state:'unobserved' as const,detail:'Cue Windows · 발송 직전 대화 확인'}:undefined;}
export function cueDesktopPackets(rows:Snapshot['rows'],id:string){
 const packets=new Set<string>();let parts:string[]=[];
 for(const row of rows){
  if(!row.text)continue;
  const text=row.text.replace(/\r\n/g,'\n').trim();
  if(text.replace(/^\[FROM:Cue\]\n+/,'').startsWith(`AH-DONE ${id} Cue\n`))parts=[text];
  else if(parts.length){
   if(/^AH-DONE |^request_id:/m.test(text)){parts=[];continue;}
   parts.push(text);
  }
  if(parts.length){
   const raw=parts.join('\n');
   if(replyPacket(raw,id,'Cue')){packets.add(raw);parts=[];}
   else if(/^AH-END$/m.test(text)||raw.length>20000)parts=[];
  }
 }
 return [...packets];
}
export function cueDesktopStep(dir:string,message:BusMessage,session:BusSession,submit=false,run:typeof invoke=invoke){return locked(async()=>{
 const binding=cueDesktopBinding(dir),body=busWireMessage(message,session);
 if(!binding?.enabled||message.to!=='Cue'||message.sessionId!==session.id)throw Error('Cue Windows 연결을 확인하세요.');
 let job=jobs(dir).find(j=>j.id===message.id);
 if(job&&(job.target!==binding.target||job.body!==body||job.sessionId!==session.id))throw Error('Cue 원래 대화·원문·프로젝트가 다릅니다.');
 if(job?.receipt)return {receipt:job.receipt};
 if(!job&&!submit)return {delivery:'uncertain' as const,issue:'기존 Cue Windows 전송 근거 확인 필요'};
 if(!job){
  if(!busMaySend(dir,'bus:'+session.id,message.id,{role:'Cue',body}))throw Error('대화 발송이 보류되었습니다.');
  job={id:message.id,sessionId:session.id,body,target:binding.target,at:new Date().toISOString(),state:'preparing'};save(dir,job);
 }
 let state=await run(binding.target,'inspect',message.id,body);
 if(!state.ready||state.target!==binding.target)throw Error('실제 Cue 대화 주소가 다릅니다.');
 if(job.state==='preparing'){
  if(state.outgoing)throw Error('같은 Cue 요청의 기존 발신 기록을 먼저 확인하세요.');
  if(state.draft&&state.draft.replace(/\s+/g,' ').trim()!==body.replace(/\s+/g,' ').trim()){
   if(!state.recoverableEncoding)throw Error('기존 Cue 초안을 보존했습니다. 비운 뒤 다시 연결하세요.');
   job.recoveredDraft={raw:state.draft,at:new Date().toISOString(),hash:createHash('sha256').update(state.draft).digest('hex')};save(dir,job);
  }
  if(!busMaySend(dir,'bus:'+session.id,message.id,{role:'Cue',body}))return {delivery:'accepted' as const,issue:'발송 보류'};
  state=await run(binding.target,'prepare',message.id,body);job.state='prepared';save(dir,job);
 }
 if(job.state==='prepared'&&!state.outgoing){
  if(!busMaySend(dir,'bus:'+session.id,message.id,{role:'Cue',body}))return {delivery:'accepted' as const,issue:'발송 보류 · 준비한 원문 보존'};
  job.state='sending';save(dir,job);
  try{state=await run(binding.target,'send',message.id,body);}catch(e){job.state='uncertain';save(dir,job);throw e;}
 }
 if(state.outgoing){job.state='delivered';save(dir,job);}
 const packets=cueDesktopPackets(state.rows,message.id);
 if(packets.length>1)throw Error('Cue 회신이 여러 개입니다. 원문 확인이 필요합니다.');
 if(packets.length===1){
  const raw=packets[0],hash=createHash('sha256').update(binding.target+'\n'+raw).digest('hex');
  job.receipt={agent:'Cue',requestId:message.id,providerMessageId:'native-cue-auto:'+hash,target:binding.target,
   transport:'native-desktop',at:new Date().toISOString(),raw};job.state='reply';save(dir,job);return {receipt:job.receipt};
 }
 if(job.state==='sending'){job.state='uncertain';save(dir,job);}
 return {delivery:job.state==='delivered'?'delivered' as const:job.state==='prepared'?'accepted' as const:'uncertain' as const,
  issue:job.state==='uncertain'?'Cue 실제 발송 확인 중 · 자동 재발송하지 않음':undefined};
 });}

import {createHash,randomBytes} from "node:crypto";
import {readFileSync} from "node:fs";
import {dirname,join} from "node:path";
import {protectKey} from "./poke-key";
import {writeTeamJson} from "./team-feed";
import {readRuns} from "./project-store";
import {members} from "./kirio";
import {stageState,resultKind,type ProjectRun} from "./project-plan";
import type {ActiveRole} from "./operating-guide";
import {approveSubmission} from "./contest-desk";
import {contestSummary,initializeContestNotices,flushContestNotices,type ContestRoom} from "./contest-telegram";
import {readHostCredential} from "./host-credentials";

export type TelegramRole=ActiveRole|"Team";
type Delivery="waiting"|"sending"|"sent"|"uncertain";
type Request={id:string;role:TelegramRole;state:Delivery|"paused";chatId?:number;topicId?:number;messageId?:number;receivedAt?:string;ackAt?:string;finishedAt?:string;ackId?:number;progress?:string;progressAt?:number;delivered?:Record<string,Delivery>};
type State={enabled:boolean;activeRole?:TelegramRole;selections?:Record<string,TelegramRole>;groups?:number[];contestRoom?:ContestRoom;generation?:string;username?:string;botId?:number;pairCode?:string;pairExpires?:number;owner?:number;offset?:number;issue?:string;updated?:string;requests:Request[]};
const filename="telegram-hub.json";
export function telegramState(dir:string):State{
  try{return JSON.parse(readFileSync(join(dir,filename),"utf8"));}
  catch(e){if((e as NodeJS.ErrnoException).code!=="ENOENT")throw e;return {enabled:false,requests:[]};}
}
function save(dir:string,patch:Partial<State>){const state={...telegramState(dir),...patch};writeTeamJson(dir,filename,state);return state;}
function updateRequest(dir:string,id:string,patch:Partial<Request>){save(dir,{requests:telegramState(dir).requests.map(r=>r.id===id?{...r,...patch}:r)});}
function keyPath(dir:string){return join(dirname(dir),"connections","telegram-hub-key.json");}
const keys=new Map<string,{protectedKey:string;value:Promise<string>}>();
const botTokenPattern=/^\d{5,}:[A-Za-z0-9_-]{25,}$/;
type BotIdentity={id:number;username:string};
const managedKeys=new Map<string,{key:string;identity:string;value:Promise<string>}>();
const inspectBot=(key:string):Promise<BotIdentity>=>call(key,"getMe");
function assertSameBot(state:State,bot:BotIdentity) {
  if (!Number.isSafeInteger(bot.id) || !bot.username ||
      (state.botId !== undefined ? state.botId !== bot.id :
        state.username?.toLowerCase() !== bot.username.toLowerCase()))
    throw Error("Telegram 서버 토큰이 저장된 봇과 일치하지 않습니다.");
}
export async function telegramToken(dir:string, inspect=inspectBot){
  const managed=readHostCredential("telegram-token");
  if (managed) {
    if (!botTokenPattern.test(managed)) throw Error("Telegram 서버 토큰 형식을 확인하세요.");
    const state=telegramState(dir);
    const identity=state.botId === undefined ? state.username : String(state.botId);
    if (!identity) throw Error("Telegram 서버 토큰을 먼저 연결하세요.");
    const previous=managedKeys.get(dir);
    if (previous?.key===managed && previous.identity===identity) return previous.value;
    const value=inspect(managed).then(bot=>{assertSameBot(state,bot);return managed;});
    managedKeys.set(dir,{key:managed,identity,value});
    void value.catch(()=>{if(managedKeys.get(dir)?.value===value)managedKeys.delete(dir);});
    return value;
  }
  const key=JSON.parse(readFileSync(keyPath(dir),"utf8"));let cached=keys.get(dir);
  if(cached?.protectedKey!==key.protectedKey){
    const value=protectKey(key.protectedKey,"Unprotect","Telegram");
    cached={protectedKey:key.protectedKey,value};keys.set(dir,cached);
    void value.catch(()=>{if(keys.get(dir)?.value===value)keys.delete(dir);});
  }
  return cached!.value;
}
async function call(key:string,method:string,payload:object={}){
  const response=await fetch("https://api.telegram.org/bot"+key+"/"+method,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload),signal:AbortSignal.timeout(method==="getUpdates"?40000:12000)});
  const data=await response.json();if(!response.ok||!data.ok)throw Error("Telegram "+method+" 요청 실패 ("+response.status+")");return data.result;
}
export async function configureTelegram(dir:string,providedKey?:string){
  const managed=readHostCredential("telegram-token");
  const key=providedKey??managed;
  if(!key||!botTokenPattern.test(key))throw Error("BotFather에서 받은 봇 토큰을 확인하세요.");
  if(managed&&key!==managed)throw Error("서버에서 관리하는 Telegram 토큰을 확인하세요.");
  if(!managed&&process.platform!=="win32")throw Error("Telegram 토큰을 운영 서버의 자격 증명으로 연결하세요.");
  const me=await inspectBot(key),webhook=await call(key,"getWebhookInfo");
  if(webhook.url)throw Error("이 봇은 다른 웹훅에서 사용 중입니다. Hub 전용 봇 토큰을 입력하세요.");
  if(managed){
    const previous=telegramState(dir);
    if(previous.username||previous.botId!==undefined){
      assertSameBot(previous,me);
      return save(dir,{enabled:true,username:me.username,botId:me.id,issue:undefined});
    }
  }else{
    const protectedKey=await protectKey(key,"Protect","Telegram");
    writeTeamJson(dirname(keyPath(dir)),"telegram-hub-key.json",{protectedKey});
    keys.delete(dir);
  }
  const state:State={enabled:true,generation:randomBytes(12).toString("hex"),username:me.username,botId:me.id,pairCode:randomBytes(16).toString("hex"),pairExpires:Date.now()+15*60000,offset:-1,requests:[]};
  writeTeamJson(dir,filename,state);return state;
}
export function setTelegramEnabled(dir:string,enabled:boolean){if(enabled&&!telegramState(dir).username)throw Error("봇 토큰을 먼저 연결하세요.");return save(dir,{enabled});}
export function configureContestRoom(dir:string,room:ContestRoom){
  const state=telegramState(dir);
  if(!state.enabled||!state.owner||!Number.isSafeInteger(room.chatId)||!state.groups?.includes(room.chatId)||
    (room.topicId!==undefined&&(!Number.isSafeInteger(room.topicId)||room.topicId<=0)))throw Error("소유자가 연결한 Telegram 그룹을 선택하세요.");
  initializeContestNotices(dir,room,state.generation);
  return save(dir,{contestRoom:room});
}
export function parseTelegramCommand(text:string){
  const match=text.trim().match(/^\/(cue|pickle|vooy|dot|instinct|poke|team)(?:@[A-Za-z0-9_]+)?\s+([\s\S]+)$/i);
  if(!match)return;
  const role:TelegramRole=match[1].toLowerCase()==="team"?"Team":members.find(r=>r.toLowerCase()===match[1].toLowerCase())!;
  if(match[2].length>2000)throw Error("요청은 2,000자 이내로 보내 주세요.");return {role,brief:match[2].trim()};
}
const label=(role:TelegramRole)=>role==="Team"?"6인 팀":role;
const help="Kirio · /team 요청으로 6인 협업\n/cue · /pickle · /vooy · /dot · /instinct · /poke\n이름만 선택한 뒤 일반 메시지를 보내도 됩니다.\n/status 진행 현황 · /stop 중지 · /resume 재개\n그룹방: 봇을 초대하고 소유자가 /bindgroup";
const keyboard={keyboard:[[{text:"/team"},{text:"/status"}],[{text:"/cue"},{text:"/pickle"},{text:"/vooy"}],[{text:"/dot"},{text:"/instinct"},{text:"/poke"}],[{text:"/stop"},{text:"/resume"}]],resize_keyboard:true};
const roomKey=(chatId:number,topicId?:number)=>chatId+":"+(topicId||0);
function roomPayload(r:Request,owner:number){return {chat_id:r.chatId??owner,...(r.topicId?{message_thread_id:r.topicId}:{}),...(r.messageId?{reply_parameters:{message_id:r.messageId,allow_sending_without_reply:true}}:{})};}
function progressText(request:Request,run?:ProjectRun){
  if(!run)return label(request.role)+" · 접수됨 · 실행 준비 중";
  const done=run.stages.filter(s=>s.status==="done").length;
  return label(request.role)+" · "+(request.state==="paused"||run.paused?"일시정지":done===run.stages.length?"완료":run.suspension?"다른 대화 대기":"진행 중")+" ("+done+"/"+run.stages.length+")\n"+
    run.stages.map(s=>s.role+(s.phase==="synthesis"?" 종합":s.phase==="plan"?" 배정":s.phase==="review"?" 상호 검토":"")+" · "+stageState(s)+(s.status==="attention"&&s.detail?" — "+s.detail:"")).join("\n");
}
type Launch=(id:string,role:TelegramRole,brief:string)=>void;
type Control=(id:string,action:"pause"|"resume"|"extend"|"evidence"|"clarify"|"retry-code"|"followup",answer?:string,stepId?:string)=>void;
type IO={token:(dir:string)=>Promise<string>;call:typeof call};
export function createTelegramPoller(dir:string,launch:Launch,io:IO={token:telegramToken,call},control?:Control){
  let receiving=false,flushing=false;
  const currentGeneration=(generation?:string)=>{const state=telegramState(dir);return state.enabled&&state.generation===generation;};
  async function flush(){
    const initial=telegramState(dir);if(flushing||!initial.enabled||!initial.owner)return;flushing=true;
    try{
      const key=await io.token(dir);if(!currentGeneration(initial.generation))return;
      const runs=readRuns(dir);
      for(const original of telegramState(dir).requests.filter(r=>r.state==="waiting"||r.state==="sending")){
        if(!currentGeneration(initial.generation))return;
        let request=telegramState(dir).requests.find(r=>r.id===original.id)!;
        if(request.state==="paused")continue;
        if(request.state==="sending"){updateRequest(dir,request.id,{state:"uncertain"});save(dir,{issue:"Telegram 답장 전송 여부를 확인하세요."});continue;}
        const run=runs.find(r=>r.id===request.id);if(run?.paused)continue;
        const steps=request.role==="Team"?run?.stages:run?.stages.filter(s=>s.role===request.role).slice(0,1);if(!steps?.length)continue;
        for(const step of steps.filter(s=>s.status==="done"&&s.result)){
          request=telegramState(dir).requests.find(r=>r.id===request.id)!;
          if(request.state==="paused"||!currentGeneration(initial.generation))break;
          const stepKey=step.id||step.role;
          if(request.delivered?.[stepKey]==="sent"||request.delivered?.[stepKey]==="uncertain")continue;
          if(request.delivered?.[stepKey]==="sending"){updateRequest(dir,request.id,{state:"uncertain",delivered:{...request.delivered,[stepKey]:"uncertain"}});save(dir,{issue:"Telegram 답장 전송 여부를 확인하세요."});break;}
          updateRequest(dir,request.id,{...(request.role==="Team"?{}:{state:"sending" as const}),delivered:{...request.delivered,[stepKey]:"sending"}});
          try{
            const title=request.role==="Team"?step.role+" · "+resultKind(run!,step):step.role,body=title+"\n"+step.result;
            await io.call(key,"sendMessage",{...roomPayload(request,initial.owner),text:body.length>3900?body.slice(0,3850)+"\n\n전체 회신은 PC의 Kirio 대화 기록에서 확인하세요.":body});
            if(!currentGeneration(initial.generation))return;
            const latest=telegramState(dir).requests.find(r=>r.id===request.id)!,delivered={...latest.delivered,[stepKey]:"sent" as const};
            const complete=steps.every(s=>s.status==="done"&&delivered[s.id||s.role]==="sent");
            updateRequest(dir,request.id,{delivered,state:latest.state==="paused"?"paused":complete?"sent":"waiting",...(complete?{finishedAt:new Date().toISOString()}:{} )});
          }catch{
            if(!currentGeneration(initial.generation))return;
            updateRequest(dir,request.id,{state:"uncertain",delivered:{...telegramState(dir).requests.find(r=>r.id===request.id)?.delivered,[stepKey]:"uncertain"}});
            save(dir,{issue:"Telegram 답장 전송 결과 확인 필요 · Hub에 실제 회신이 저장돼 있습니다."});break;
          }
        }
        request=telegramState(dir).requests.find(r=>r.id===request.id)!;
        const progress=progressText(request,run);
        if(request.ackId&&request.state!=="uncertain"&&progress!==request.progress&&(request.state==="sent"||Date.now()-(request.progressAt||0)>=3000)){
          updateRequest(dir,request.id,{progressAt:Date.now()});
          try{await io.call(key,"editMessageText",{chat_id:request.chatId??initial.owner,message_id:request.ackId,text:progress});if(currentGeneration(initial.generation))updateRequest(dir,request.id,{progress});}catch{}
        }
      }
      const room=telegramState(dir).contestRoom;
      if(room&&telegramState(dir).groups?.includes(room.chatId))await flushContestNotices(dir,room,initial.generation,
        payload=>io.call(key,"sendMessage",payload),()=>currentGeneration(initial.generation)&&JSON.stringify(telegramState(dir).contestRoom)===JSON.stringify(room));
    }catch(e){if(currentGeneration(initial.generation))save(dir,{issue:(e as Error).message.includes("Telegram")?(e as Error).message:"Telegram 연결을 확인하세요."});}
    finally{flushing=false;}
  }
  async function tick(waitSeconds=0){
    const initial=telegramState(dir);if(receiving||!initial.enabled)return;receiving=true;
    try{
      const key=await io.token(dir);
      const updates=await io.call(key,"getUpdates",{offset:initial.offset??-1,limit:50,timeout:waitSeconds,allowed_updates:["message"]});
      if(!currentGeneration(initial.generation))return;
      const latest=telegramState(dir);if(latest.issue==="Telegram 연결을 확인하세요."||latest.issue?.startsWith("Telegram getUpdates 요청 실패"))save(dir,{issue:undefined});
      for(const update of updates){
        const state=telegramState(dir);if(!currentGeneration(initial.generation))return;if(update.update_id<(state.offset??-1))continue;
        const message=update.message,text=message?.text,chat=message?.chat,privateChat=chat?.type==="private"&&message.from?.id===chat.id;
        if(typeof text==="string"&&!message.from?.is_bot){
          const mention=text.match(/^\/\w+@([A-Za-z0-9_]+)/)?.[1],addressed=!mention||mention.toLowerCase()===state.username?.toLowerCase();
          if(privateChat&&!state.owner&&state.pairCode&&Date.now()<(state.pairExpires||0)&&text==="/start "+state.pairCode){
            save(dir,{owner:chat.id,pairCode:undefined,pairExpires:undefined});
            await io.call(key,"sendMessage",{chat_id:chat.id,text:"Kirio 연결 완료.\n"+help,reply_markup:keyboard});
          }else if(state.owner&&message.from?.id===state.owner&&addressed){
            const group=chat?.type==="group"||chat?.type==="supergroup",command=text.trim().replace(/@[A-Za-z0-9_]+(?=\s|$)/,"");
            if(group&&command==="/bindgroup"){
              save(dir,{groups:[...new Set([...(state.groups||[]),chat.id])]});
              await io.call(key,"sendMessage",{chat_id:chat.id,...(message.message_thread_id?{message_thread_id:message.message_thread_id}:{}),text:"이 방을 연결했습니다. 소유자의 /team 요청으로 6인이 협업합니다. 다른 참가자와 봇 메시지는 실행하지 않습니다."});
            }else if(privateChat||(group&&state.groups?.includes(chat.id))){
              const destination={chat_id:chat.id,...(message.message_thread_id?{message_thread_id:message.message_thread_id}:{})},room=roomKey(chat.id,message.message_thread_id);
              const selected=command.match(/^\/(cue|pickle|vooy|dot|instinct|poke|team)$/i);
              const role:TelegramRole|undefined=selected?(selected[1].toLowerCase()==="team"?"Team":members.find(r=>r.toLowerCase()===selected[1].toLowerCase())):undefined;
              const choose=(role:TelegramRole)=>save(dir,{...(privateChat?{activeRole:role}:{}),selections:{...telegramState(dir).selections,[room]:role}});
              try{
                if(command==="/contests"){
                  await io.call(key,"sendMessage",{...destination,text:contestSummary(dir),disable_notification:true});
                }else if(/^\/contest_(pause|resume|answer|approve)\b/.test(command)){
                  if(!state.contestRoom||state.contestRoom.chatId!==chat.id||(state.contestRoom.topicId||0)!==(message.message_thread_id||0))throw Error("공모전 운영 그룹에서 결정해 주세요.");
                  const match=command.match(/^\/contest_(pause|resume|answer|approve)\s+([a-f\d-]{8,36})(?:\s+([\s\S]+))?$/i);
                  if(!match)throw Error("/contest_answer 프로젝트번호 답변 형식으로 보내 주세요.");
                  const runs=readRuns(dir).filter(r=>r.contest&&r.id.startsWith(match[2])),run=runs.length===1?runs[0]:undefined;
                  if(!run||!control)throw Error("공모전 프로젝트번호를 확인하세요. /contests");
                  const action=match[1],answer=match[3]?.trim(),round=run.council?.rounds.at(-1);
                  if(action==="approve")approveSubmission(dir,run.contest!.key);
                  else if(action==="pause")control(run.id,"pause");
                  else if(action==="resume"){
                    if(run.council?.code?.state==="attention")control(run.id,"retry-code");
                    else if(run.council?.state==="hold"&&!round?.closed)control(run.id,"extend");
                    else if(run.council?.state==="hold")throw Error("보류 사유에 대한 답변을 /contest_answer 프로젝트번호 내용으로 보내 주세요.");
                    else control(run.id,"resume");
                  }else{
                    if(!answer||answer.length>2000)throw Error("답변은 1~2,000자로 적어 주세요.");
                    const waiting=run.stages.find(s=>s.status==="attention"&&(!round||s.roundId===round.id));
                    if(run.council&&round?.closed)control(run.id,"evidence",answer);
                    else if(waiting){
                      if(run.paused)control(run.id,"resume");
                      if(run.council?.state==="hold")control(run.id,"extend");
                      control(run.id,"clarify",answer,waiting.id);
                    }
                    else if(!run.council&&run.stages.every(s=>s.status==="done")){
                      const hash=createHash("sha256").update(run.id+"/decision/"+update.update_id).digest("hex"),turn=[hash.slice(0,8),hash.slice(8,12),hash.slice(12,16),hash.slice(16,20),hash.slice(20,32)].join("-");
                      control(run.id,"followup",answer,turn);
                    }else throw Error("현재 서비스 회신을 기다리는 중입니다. /contests로 진행을 확인하세요.");
                  }
                  await io.call(key,"sendMessage",{...destination,text:run.title+" · "+(action==="pause"?"일시정지했습니다.":action==="approve"?"Pickle 제출 승인을 기록했습니다.":"결정을 기록하고 이어갑니다."),disable_notification:true});
                }else if(role){
                  choose(role);await io.call(key,"sendMessage",{...destination,text:label(role)+" 선택됨. 다음 메시지에 요청을 입력하세요."+(role==="Team"?" Cue 배정 → 5명 작업 → Cue 종합을 이 방에 전달합니다.":""),...(privateChat?{reply_markup:keyboard}:{})});
                }else if(command==="/stop"||command==="/resume"){
                  const request=state.requests.filter(r=>(r.chatId??state.owner)===chat.id&&(r.topicId||0)===(message.message_thread_id||0)&&(command==="/stop"?r.state==="waiting":r.state==="paused")).at(-1);
                  if(!request||!control)throw Error("중지·재개할 요청이 없습니다.");
                  control(request.id,command==="/stop"?"pause":"resume");updateRequest(dir,request.id,{state:command==="/stop"?"paused":"waiting"});
                  await io.call(key,"sendMessage",{...destination,text:command==="/stop"?"이 요청의 다음 작업을 중지했습니다. 이미 전송된 요청은 서비스에서 처리될 수 있습니다. /resume으로 이어갑니다.":"저장된 요청을 이어갑니다."});
                }else if(command==="/status"){
                  const requests=state.requests.filter(r=>(r.chatId??state.owner)===chat.id&&(r.topicId||0)===(message.message_thread_id||0)).slice(-4),runs=readRuns(dir);
                  await io.call(key,"sendMessage",{...destination,text:requests.length?requests.map(r=>progressText(r,runs.find(run=>run.id===r.id))+(r.state==="uncertain"?"\nTelegram 전송 확인 필요":"")).join("\n\n").slice(0,3900):"진행 중인 요청이 없습니다.\n"+help});
                }else{
                  const active=state.selections?.[room]||(privateChat?state.activeRole:undefined),request=parseTelegramCommand(text)||(!text.trimStart().startsWith("/")&&active?parseTelegramCommand("/"+active+" "+text):undefined);
                  if(!request)await io.call(key,"sendMessage",{...destination,text:help,...(privateChat?{reply_markup:keyboard}:{})});
                  else{
                    choose(request.role);
                    const hash=createHash("sha256").update(state.username+"/"+update.update_id).digest("hex"),id=[hash.slice(0,8),hash.slice(8,12),hash.slice(12,16),hash.slice(16,20),hash.slice(20,32)].join("-");
                    if(!telegramState(dir).requests.some(r=>r.id===id)){
                      launch(id,request.role,request.brief);
                      const pending:Request={id,role:request.role,state:"waiting",chatId:chat.id,topicId:message.message_thread_id,messageId:message.message_id,receivedAt:new Date().toISOString()};
                      save(dir,{requests:[...telegramState(dir).requests,pending]});
                      // Persist work before acknowledging: an ambiguous ack must not resend it.
                      try{
                        const ack=await io.call(key,"sendMessage",{...roomPayload(pending,state.owner),text:label(request.role)+" · 접수했습니다. 실제 서비스로 전달 중입니다."+(request.role==="Team"?"\nCue 업무 배정 → 담당자별 작업 → Cue 종합\n각자의 실제 답변이 이 방에 올라옵니다.":"")});
                        if(currentGeneration(initial.generation))updateRequest(dir,id,{ackId:ack?.message_id,ackAt:new Date().toISOString()});
                      }catch{}
                    }
                  }
                }
              }catch(e){await io.call(key,"sendMessage",{...destination,text:(e as Error).message.slice(0,800)});}
            }
          }
        }
        if(!currentGeneration(initial.generation))return;save(dir,{offset:update.update_id+1,updated:new Date().toISOString()});
      }
    }catch(e){if(currentGeneration(initial.generation))save(dir,{issue:(e as Error).message.includes("Telegram")?(e as Error).message:"Telegram 연결을 확인하세요."});}
    finally{receiving=false;}
    if(waitSeconds===0)await flush();
  }
  return Object.assign(tick,{flush});
}
const registry=globalThis as typeof globalThis&{telegramHubWorkers?:Map<string,{receive?:ReturnType<typeof setTimeout>;outbox:ReturnType<typeof setInterval>}>};
export function startTelegramHub(dir:string,launch:Launch,control?:Control){
  const workers=registry.telegramHubWorkers??=new Map();if(workers.has(dir))return;
  const poll=createTelegramPoller(dir,launch,undefined,control);
  const flush = () => { void poll.flush().catch(() => {}); };
  const worker:{receive?:ReturnType<typeof setTimeout>;outbox:ReturnType<typeof setInterval>}={outbox:setInterval(flush,1000)};
  worker.outbox.unref();workers.set(dir,worker);
  const receive = async () => {
    let retryDelay = 2000;
    try {
      await poll(25);
      const state = telegramState(dir);
      if (state.enabled && !state.issue) retryDelay = 50;
    } finally {
      worker.receive = setTimeout(() => void receive().catch(() => {}), retryDelay);
      worker.receive.unref();
    }
  };
  void receive().catch(() => {});
  flush();
}

import {createHash} from "node:crypto";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {readDesk} from "./contest-desk";
import {submissionReceipt} from "./contest-status";
import {agendaNames,ballot,responseText,roundSteps} from "./kirio";
import {readRuns} from "./project-store";
import {writeTeamJson} from "./team-feed";

export type ContestRoom={chatId:number;topicId?:number};
type Notice={key:string;text:string;decision:boolean};
type Ledger={binding:string;deliveries:Record<string,"sent"|"sending"|"uncertain">;lastSentAt?:number;welcome?:string};
const file="contest-telegram.json";
const digest=(value:string)=>createHash("sha256").update(value).digest("hex").slice(0,16);
const short=(value:string,n=200)=>value.replace(/^request_id\s*:[^\n]*\n?/gim,"").replace(/\s+/g," ").trim().slice(0,n);
const stamp=(value:string)=>new Intl.DateTimeFormat("ko-KR",{timeZone:"Asia/Seoul",month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit"}).format(new Date(value));
const binding=(room:ContestRoom,generation?:string)=>JSON.stringify([generation,room.chatId,room.topicId||0]);
function readLedger(dir:string):Ledger|undefined{
  try{return JSON.parse(readFileSync(join(dir,file),"utf8"));}
  catch(error){if((error as NodeJS.ErrnoException).code!=="ENOENT")throw error;}
}
export function contestSummary(dir:string){
  const desk=readDesk(dir),runs=readRuns(dir),scan=desk.scans.at(-1);
  return ["공모전 팀 운영 · 한국 시간 매일 12:00",desk.enabled?"다음 탐색 "+stamp(desk.next):"정오 탐색 중지",
    "Instinct 선별 → 6인 기획·투표·역할 분담·제작 → Pickle 제출",
    desk.autoSubmit?"최종 검증된 무료 참가 제출은 Pickle이 진행합니다.":"최종 검증 뒤 제출 승인 대기",
    scan?"최근 탐색 "+scan.day+" · "+scan.count+"건 · "+(scan.imported?"선별 완료":"선별 중"):"첫 탐색 대기",
    ...desk.opportunities.slice(-10).map(o=>{const run=runs.find(r=>r.id===o.councilId),submission=runs.find(r=>r.id===o.submissionId),receipt=submissionReceipt(submission),round=run?.council?.rounds.at(-1);
      const status=receipt?"접수 확인":submission?"Pickle 제출 진행":run?.paused?"일시정지":run?.council?.state==="hold"?"결정·확인 대기":run?.council?.state==="complete"?"최종 검증 완료":round?agendaNames[round.agenda]:"대기열";
      return o.id.slice(0,8)+" · "+o.title+" · "+status+" · 마감 "+stamp(o.deadline);}),
    "진행 조회 /contests · 답변 /contest_answer 프로젝트번호 내용 · 중지 /contest_pause 프로젝트번호 · 재개 /contest_resume 프로젝트번호"
  ].filter(Boolean).join("\n").slice(0,3900);
}
export function contestNotices(dir:string,now=Date.now()):Notice[]{
  const desk=readDesk(dir),runs=readRuns(dir),events:Notice[]=[];
  for(const scan of desk.scans.slice(-7)){
    const selected=desk.opportunities.filter(o=>o.day===scan.day);
    events.push({key:"scan/"+scan.id+"/"+(scan.imported?"selected":"started"),decision:false,text:scan.day+" 공모전 탐색 · "+scan.count+"건\n"+scan.sources.join(" / ")+"\n"+(scan.imported?"선별 "+selected.length+"건\n"+selected.map(o=>o.title+" · "+o.merit+"/5 · 예상 "+o.hours+"시간 · 마감 "+stamp(o.deadline)).join("\n"):"Instinct가 공식 요강·자격·AI 허용·비용·참여 가치를 확인합니다.")});
    if(scan.issue)events.push({key:"scan-issue/"+scan.id+"/"+digest(scan.issue),decision:true,text:"공모전 선별 확인 필요\n"+short(scan.issue,600)});
  }
  for(const run of runs.filter(r=>r.contest&&r.contest.kind!=="scan")){
    const id=run.id.slice(0,8),heading=run.title+" · "+id;
    if(run.contest!.kind==="submission"){
      const receipt=submissionReceipt(run),step=run.stages.findLast(s=>s.role==="Pickle"),result=step?.result||step?.detail||"";
      const done=step?.status==="done",blocked=step?.status==="attention";
      events.push({key:"submission/"+run.id+"/"+step?.id+"/"+(receipt?"receipt":done||blocked?"blocked":"started"),decision:!receipt&&(done||blocked),text:heading+"\n"+(receipt?"Pickle 실제 접수 확인: "+receipt:done||blocked?"접수 완료는 확인되지 않았습니다.\n"+short(result,1200)+"\n/contest_answer "+id+" 답변 내용":"Pickle이 최종본과 공식 접수처를 대조하고 제출합니다. 접수증이 확인되면 알려드립니다.")});
      continue;
    }
    events.push({key:"entry/"+run.id,decision:false,text:heading+"\nCue·Pickle·Vooy·Dot·Instinct·Poke의 기획과 역할 제안을 시작합니다.\n마감 "+stamp(run.contest!.deadline!)});
    for(const round of run.council?.rounds.filter(r=>r.closed)||[]){
      const steps=roundSteps(run,round);
      const summaries=steps.filter(s=>s.status==="done").map(s=>{
        const body = responseText(s);
        const review = round.production && round.agenda === "review" ? body.match(/^REVIEW:\s*([^\r\n]+)/im)?.[1] : undefined;
        return s.role+" · "+(round.agenda.endsWith("Vote")?(ballot(body)||"표 확인 필요"):short(review || body,180));
      });
      events.push({key:"round/"+round.id,decision:false,text:heading+" · "+agendaNames[round.agenda]+"\n"+summaries.join("\n")+"\n결과: "+short(round.outcome||"회신 기록 완료",400)});
    }
    const round=run.council?.rounds.at(-1),attention=run.stages.filter(s=>s.roundId===round?.id&&s.status==="attention");
    if(!run.paused&&(!run.contest?.deadline||Date.parse(run.contest.deadline)>now)&&(run.council?.state==="hold"||attention.length||run.council?.code?.state==="attention")){
      const reason=[run.council?.reason,run.council?.code?.state==="attention"?run.council.code.result:undefined,...attention.map(s=>s.role+": "+s.detail)].filter(Boolean).join("\n")||"현재 회차를 확인해 주세요.";
      const question=attention.map(s=>s.nativeReply||s.browserReply?.body||s.messengerReply?.body||s.detail||"").find(body=>body.includes("AUTOSS-ASK"));
      const decision=!!question||!!round?.closed&&(!round.production ||
        /서명|본인 ?인증|로그인|결제|사용자 확인|참가자격|서약|권리 양도/i.test(reason));
      const detail=question?short(question,1100):round?.closed?short(reason,1100):"일부 서비스의 회신 또는 연결 확인이 지연되어 이 작업을 대기하고 있습니다. 이미 보낸 요청은 중복 발송하지 않습니다.";
      const action = decision ? "\n답변: /contest_answer "+id+" 판단·추가 정보" :
        "\n진행 조회: /contests" + (round?.closed ? "" : " · 대기 회차 재개: /contest_resume "+id);
      events.push({key:"decision/"+run.id+"/"+digest((round?.id||"")+reason),decision,text:heading+(decision?" · 결정 필요\n":" · 진행 대기\n")+detail+action});
    }
  }
  if(desk.issue)events.push({key:"desk-issue/"+digest(desk.issue),decision:true,text:"공모전 운영 확인 필요\n"+short(desk.issue,900)});
  return events;
}
export function initializeContestNotices(dir:string,room:ContestRoom,generation?:string){
  const prior=readLedger(dir),key=binding(room,generation);if(prior?.binding===key)return;
  // On binding an existing workspace, report its current state, not its entire history.
  const deliveries=Object.fromEntries(contestNotices(dir).filter(n=>!n.decision).map(n=>[n.key,"sent" as const]));
  writeTeamJson(dir,file,{binding:key,deliveries,welcome:contestSummary(dir)} satisfies Ledger);
}
export async function flushContestNotices(dir:string,room:ContestRoom,generation:string|undefined,
  send:(payload:object)=>Promise<unknown>,current:()=>boolean,now=Date.now()){
  const ledger=readLedger(dir);if(!ledger||ledger.binding!==binding(room,generation)||!current()||now-(ledger.lastSentAt||0)<1500)return;
  let recovered=false;
  for(const [key,state] of Object.entries(ledger.deliveries))if(state==="sending"){ledger.deliveries[key]="uncertain";recovered=true;}
  const notices=contestNotices(dir,now),event=ledger.welcome?{key:"welcome",text:ledger.welcome,decision:false}:notices.filter(n=>!ledger.deliveries[n.key]).sort((a,b)=>Number(b.decision)-Number(a.decision))[0];
  if(!event){if(recovered)writeTeamJson(dir,file,ledger);return;}
  ledger.deliveries[event.key]="sending";ledger.lastSentAt=now;delete ledger.welcome;writeTeamJson(dir,file,ledger);
  try{
    await send({chat_id:room.chatId,...(room.topicId?{message_thread_id:room.topicId}:{}),text:event.text.slice(0,3900),disable_notification:!event.decision});
    if(!current()||readLedger(dir)?.binding!==ledger.binding)return;
    ledger.deliveries[event.key]="sent";writeTeamJson(dir,file,ledger);
  }catch(error){
    if(current()&&readLedger(dir)?.binding===ledger.binding){ledger.deliveries[event.key]="uncertain";writeTeamJson(dir,file,ledger);}
    throw error;
  }
}

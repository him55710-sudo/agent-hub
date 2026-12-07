import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { writeTeamJson } from "./team-feed";
import { readRuns } from "./project-store";
import { activeSteps, type ProjectRun, type Step } from "./project-plan";
import { councilResult, members, type Meeting } from "./kirio";
import { seoulDay, offsetDay } from "./planner";
import type { ActiveRole } from "./operating-guide";

export type Candidate = {
  title:string; url:string; deadline:string; hours:number; merit:number; reason:string;
};
type Opportunity = Candidate & { id:string; day:string; councilId?:string; approved?:string; submissionId?:string };
type ScanDiscovery = {sources:string[]; count:number};
type Scan = ScanDiscovery & {day:string; id:string; imported?:boolean; issue?:string};
type DiscoveryRetry = {day:string; attempts:number; nextAt:string};
export type ContestState = {enabled:boolean; next:string; scans:Scan[]; opportunities:Opportunity[]; issue?:string; autoSubmit?:boolean; authorizedAt?:string; discoveryRetry?:DiscoveryRetry};
export type ContestJob = {kind:"scan"|"entry"|"submission"; key:string; deadline?:string; latestStart?:number; research?:string; focus?:{rank:number;until:string}; discovery?:ScanDiscovery};
export function contestDeadline(job?:ContestJob) {
  const explicit = Date.parse(job?.deadline ?? "");
  if (Number.isFinite(explicit)) return explicit;
  const noon = job?.kind === "scan" ? Date.parse(job.key + "T12:00:00+09:00") : NaN;
  return Number.isFinite(noon) ? noon + 86_400_000 : Infinity;
}
export function contestDispatchRank(job:ContestJob,round?:Meeting) {
  if (job.kind === "submission") return 0;
  if (job.kind === "scan") return 1;
  return round?.production && ["revise","finalVote"].includes(round.agenda) ? 2 : 3;
}
export function contestRunPriority(run:ProjectRun,now:number) {
  const focus=run.contest?.focus;
  return focus && Date.parse(focus.until)>now ? focus.rank : Infinity;
}
type Launch = (id:string, title:string, brief:string, roles:ActiveRole[], job:ContestJob)=>void;
const file = "contest-desk.json";
const uuid = (key:string) => {
  const hash=createHash("sha256").update("autoss-contests/v1/"+key).digest("hex");
  return [hash.slice(0,8),hash.slice(8,12),hash.slice(12,16),hash.slice(16,20),hash.slice(20,32)].join("-");
};
export function nextNoon(now:Date) {
  const day=seoulDay(now);
  return new Date((now.getTime()<Date.parse(day+"T12:00:00+09:00")?day:offsetDay(day,1))+"T12:00:00+09:00").toISOString();
}
function latestNoonDay(now:Date) {
  const day=seoulDay(now);
  return +now < Date.parse(day+"T12:00:00+09:00") ? offsetDay(day,-1) : day;
}
export function readDesk(dir:string, now=new Date()):ContestState {
  try {return JSON.parse(readFileSync(join(dir,file),"utf8"));}
  catch(e){if((e as NodeJS.ErrnoException).code!=="ENOENT")throw e;}
  const day=seoulDay(now);
  const state:ContestState={enabled:true,next:new Date(day+"T12:00:00+09:00").toISOString(),scans:[],opportunities:[]};
  writeTeamJson(dir,file,state);
  return state;
}
export function editDesk(dir:string, edit:(s:ContestState)=>void) {
  const s=readDesk(dir); edit(s);writeTeamJson(dir,file,s);return s;
}
// Both the Hub clock and the desktop automation use the same dated scan ID.
export function requestDailyScan(dir:string,now=new Date()) {
  return editDesk(dir,s=>{
    const day=seoulDay(now),noon=Date.parse(day+"T12:00:00+09:00");
    s.enabled=true;
    if(+now>=noon&&!s.scans.some(scan=>scan.day===day))s.next=new Date(noon).toISOString();
  });
}
function publicUrl(input:unknown) {
  if(typeof input!=="string"||input.length>1500)return;
  try {const u=new URL(input);if(u.protocol!=="https:"||u.username||u.password||!u.hostname.includes("."))return;
    u.hash="";for(const k of [...u.searchParams.keys()])if(/^utm_/i.test(k))u.searchParams.delete(k);
    u.searchParams.sort();return u.href;
  } catch {return;}
}
export function selectedEntries(result:string, now:number, invalid?:(line:number)=>void):Candidate[] {
  const lines=result.split(/\r?\n/).map(s=>s.trim()).filter(s=>/^ENTRY\s+/i.test(s));
  if(!lines.length && !/^NO_MATCH\s*$/m.test(result))throw Error("Instinct 회신에서 선정 목록 형식을 확인하세요.");
  return lines.flatMap((line,index)=>{
    try {
    const x=JSON.parse(line.replace(/^ENTRY\s+/i,"")),url=publicUrl(x.url);
    if(!url||typeof x.title!=="string"||!x.title.trim()||x.title.length>200||
      typeof x.reason!=="string"||!x.reason.trim()||x.reason.length>2000||x.eligible!==true||
      !Number.isInteger(x.merit)||x.merit<1||x.merit>5||!Number.isFinite(x.hours)||x.hours<=0||
      typeof x.deadline!=="string"||!/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d)?(?:Z|[+-]\d\d:\d\d)$/.test(x.deadline)||
      !Number.isFinite(Date.parse(x.deadline)))throw Error("선정 후보의 자격·마감 시각·소요 시간·선정 근거를 확인하세요.");
    return Date.parse(x.deadline)>now?[{title:x.title.trim(),url,reason:x.reason.trim(),hours:x.hours,merit:x.merit,deadline:new Date(x.deadline).toISOString()}]:[];
    } catch(error){if(!invalid)throw error;invalid(index+1);return [];}
  });
}
export function priority(a:Candidate,b:Candidate){
  const latestStart=(x:Candidate)=>Date.parse(x.deadline)-x.hours*3600000;
  return latestStart(a)-latestStart(b)||b.merit-a.merit||a.url.localeCompare(b.url);
}
export function approveSubmission(dir:string,id:string,now=new Date()) {
  const runs=readRuns(dir);
  return editDesk(dir,s=>{
    const o=s.opportunities.find(o=>o.id===id),r=runs.find(r=>r.id===o?.councilId);
    if(r?.council?.internalDraft)throw Error("내부 검토만 진행한 프로젝트입니다. 제출 요건의 별도 검증이 필요합니다.");
    if(!o||!r||!councilResult(r)||Date.parse(o.deadline)<=+now)throw Error("마감 전 최종 검증을 마친 프로젝트를 선택하세요.");
    o.approved??=now.toISOString();
  });
}
type Lead={title:string;url:string};
type SearchResult={leads:Lead[];sources:string[];availableSources?:number};
async function source(url:string) {
  const r=await fetch(url,{cache:"no-store",signal:AbortSignal.timeout(12000)});
  if(!r.ok)throw Error("HTTP "+r.status);return r;
}
export async function discover():Promise<SearchResult> {
  const feeds=[
    {name:"WEVITY",run:async(page:number)=>{
      const html=await (await source("https://www.wevity.com/?c=find&s=1&gp="+page)).text();
      const leads:Lead[]=[];const known=new Set<string>();
      for(const m of html.matchAll(/<a\b[^>]*href=["']([^"']*gbn=view[^"']*\bix=\d+[^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi)){
        const title=m[2].replace(/<[^>]*>/g,"").replace(/&amp;/g,"&").trim();
        const parsed=new URL(m[1].replace(/&amp;/g,"&"),"https://www.wevity.com/");
        parsed.searchParams.delete("gp");const url=parsed.href;
        if(title&&!known.has(url)){known.add(url);leads.push({title,url});}
      }return leads;
    }},
    {name:"Devpost",run:async(page:number)=>{
      const data=await (await source("https://devpost.com/api/hackathons?status%5B%5D=open&order_by=deadline&page="+page)).json();
      return (data.hackathons as Lead[]).filter(x=>publicUrl(x.url)&&typeof x.title==="string").map(({title,url})=>({title,url}));
    }}
  ];
  const results=await Promise.all(feeds.map(async feed=>{
    const unique=new Map<string,Lead>();let failures=0,pagesRead=0;
    for(const page of [1,2,3,4]){
      try {const before=unique.size;for(const lead of await feed.run(page))unique.set(lead.url,lead);
        pagesRead++;
        if(before===unique.size)break;
      } catch {failures++;break;}
    }
    return {leads:[...unique.values()],available:pagesRead>0,source:feed.name+" · "+unique.size+"건"+(failures?" (일부 조회 실패)":"")};
  }));
  const sources=results.map(r=>r.source), lists=results.map(r=>r.leads);
  const leads=Array.from({length:Math.max(...lists.map(l=>l.length))},(_,i)=>lists.flatMap(l=>l[i]?[l[i]]:[])).flat();
  return {leads,sources,availableSources:results.filter(result=>result.available).length};
}
function scanBrief(day:string, leads:Lead[]){
  const listings=[];let remaining=30000;
  for(const lead of leads){
    const line=lead.title.replace(/\s+/g," ").slice(0,120)+" "+lead.url;
    if(line.length+1>remaining)break;
    listings.push(line);remaining-=line.length+1;
  }
  return [day+" 공모전 발굴 담당 Instinct. 국내외 공모전·슬로건·해커톤의 공식 공고를 폭넓게 조사하세요. 아래 목록 밖의 공고도 찾으세요.",
    "온라인 완수·제출, 실제 참가자의 자격, AI 사용 규칙, 비용, 심사 기준, 상금·효익, 경쟁 강도와 제작 난이도를 공식 공고에서 확인하세요. 기존 무료·포함 사용량으로 가능한 후보를 우선합니다. 필수 유료 도구·참가비, AI 사용 불명확, 확인되지 않은 나이·소속·경력 조건이 있으면 선정하지 말고 검토 보류 이유를 일반 본문에 적으세요. 에이전트 여섯 개는 도구이며 실제 인간 팀원 여섯 명으로 허위 등록하지 마세요. 참여 가치가 높은 후보 모두를 선별하고 중복·종료·참가 불가는 제외하세요. merit는 상대 평가이며 근거 없이 수상 확률 숫자를 만들지 마세요.",
    '선정한 공고마다 한 줄로 ENTRY {"title":"공모명","url":"https://공식공고","deadline":"YYYY-MM-DDTHH:mm+09:00","eligible":true,"hours":4,"merit":4,"reason":"자격·AI 허용·심사 적합성·예상 난이도와 가치 근거"} 형식을 사용하세요. merit는 1~5, hours는 예상 총 작업시간입니다. 적합한 후보가 없으면 NO_MATCH 한 줄과 조사 근거를 적으세요.',
    "조사 출발점",...listings].join("\n");
}
function restoreDispatchedScans(state:ContestState,runs:ProjectRun[]) {
  const recorded=new Set(state.scans.map(scan=>scan.id));
  const prior=runs.filter(run=>run.contest?.kind==="scan" &&
    run.id===uuid("scan/"+run.contest.key) && !recorded.has(run.id));
  for(const run of prior){
    const {key,discovery}=run.contest!;
    // Older runs may retain the original handoff but no feed counts.
    const listed=run.brief.split(/\r?\n조사 출발점\s*\r?\n/)[1]?.split(/\r?\n/)
      .filter(line=>/\shttps:\/\/\S+$/.test(line)).length ?? 0;
    state.scans.push({day:key,id:run.id,...(discovery ?? {
      count:listed,sources:["기존 요청에 포함된 조사 출발점 "+listed+"건 · 당시 전체 수집 수 미기록"],
    })});
  }
  if(prior.length)state.scans.sort((a,b)=>a.day.localeCompare(b.day));
  return prior.length>0;
}

async function dispatchDueScan(dir:string,launch:Launch,state:ContestState,now:Date,
  search:()=>Promise<SearchResult>,clock:()=>Date) {
  if(!state.enabled || Date.parse(state.next)>+now)return;
  const day=latestNoonDay(now),id=uuid("scan/"+day);
  if(state.scans.some(scan=>scan.id===id)){
    state.next=nextNoon(now);delete state.discoveryRetry;writeTeamJson(dir,file,state);
    return;
  }
  const retry=state.discoveryRetry?.day===day ? state.discoveryRetry : undefined;
  if(retry && Date.parse(retry.nextAt)>+now)return;

  const found=await search();
  const readyAt=clock();
  state=readDesk(dir,readyAt);
  if(!state.enabled || Date.parse(state.next)>+readyAt || latestNoonDay(readyAt)!==day)return;
  restoreDispatchedScans(state,readRuns(dir));
  if(!state.scans.some(scan=>scan.id===id)){
    const latestRetry=state.discoveryRetry?.day===day ? state.discoveryRetry : undefined;
    if(latestRetry && Date.parse(latestRetry.nextAt)>+readyAt)return;
    const attempts=latestRetry?.attempts ?? 0;
    const retryAfter=[5,15][attempts];
    if(found.availableSources===0 && retryAfter && +readyAt+retryAfter*60_000<Date.parse(nextNoon(readyAt))){
      state.discoveryRetry={day,attempts:attempts+1,nextAt:new Date(+readyAt+retryAfter*60_000).toISOString()};
      writeTeamJson(dir,file,state);
      return;
    }
    const discovery={sources:found.availableSources===0 ? [...found.sources,"Instinct 직접 조사"] : found.sources,count:found.leads.length};
    launch(id,"공모 탐색 · "+day,scanBrief(day,found.leads),["Instinct"],{kind:"scan",key:day,deadline:nextNoon(readyAt),discovery});
    state.scans.push({day,id,...discovery});
  }
  state.next=nextNoon(readyAt);delete state.discoveryRetry;writeTeamJson(dir,file,state);
}

export async function contestTick(dir:string,launch:Launch,at?:Date,search=discover,clock=()=>at??new Date()) {
  const now=clock();
  let state=readDesk(dir,now);
  let scanIssue="";
  if(restoreDispatchedScans(state,readRuns(dir)))writeTeamJson(dir,file,state);
  try {await dispatchDueScan(dir,launch,state,now,search,clock);}
  catch(error){scanIssue=(error as Error).message;}
  state=readDesk(dir,now);
  const runs=readRuns(dir);let dirty=restoreDispatchedScans(state,runs);
  for(const scan of state.scans.filter(s=>!s.imported)){
    const step=runs.find(r=>r.id===scan.id)?.stages.findLast(s=>s.role==="Instinct"&&s.status==="done");if(!step)continue;
    try {
      const invalid:number[]=[];
      for(const x of selectedEntries(step.result||"",+now,index=>invalid.push(index))){
        const id=uuid(x.url);
        if(!state.opportunities.some(o=>o.id===id)){state.opportunities.push({...x,id,day:scan.day});dirty=true;}
      }
      if(invalid.length)throw Error("선정 회신의 "+invalid.join(", ")+"번째 항목을 확인하세요. 올바른 후보는 등록했습니다.");
      scan.imported=true;delete scan.issue;dirty=true;
    } catch(e){const msg=(e as Error).message;if(scan.issue!==msg){scan.issue=msg;dirty=true;}}
  }
  if(dirty)writeTeamJson(dir,file,state);
  for(const x of [...state.opportunities].sort(priority)){
    if(Date.parse(x.deadline)<=+now)continue;
    const reviewed=runs.find(r=>r.id===x.councilId);
    if(reviewed?.council?.internalDraft)continue;
    const verified=reviewed&&councilResult(reviewed);
    if(state.autoSubmit&&state.authorizedAt&&!x.approved&&verified&&
      verified.contributions.every(c=>c.item?.trim())&&verified.votes.every(v=>v.choice==="YES")){
      x.approved=now.toISOString();dirty=true;
    }
    if(x.approved&&!x.submissionId){
      const run=reviewed, final=verified;
      if(!final)continue;
      const id=uuid("submit/"+x.id);
      if(!runs.some(r=>r.id===id))launch(id,x.title+" · 제출",[x.title,x.url,"마감 "+x.deadline,
        "오너가 이 공고의 검증된 최종본을 Pickle이 제출하도록 승인했습니다. 제출 직전에 공식 접수처의 현재 요강·마감·AI 허용·실제 참가자격·제출물 파일을 다시 대조하세요. 기존 포함 사용량과 무료 참가 범위에서 제출합니다. 비용 결제, 확인되지 않은 개인정보·소속·경력 입력, 별도 권리 양도나 본인 인증이 필요하면 해당 단계만 멈추고 BLOCK: 뒤에 정확한 질문과 공고 근거를 적으세요. 일반적인 제출을 다시 승인받을 필요는 없습니다.",
        "에이전트는 도구이며 실제 인간 참가자로 등록하지 마세요. 접수 이력을 먼저 확인해 중복 제출을 피하세요. 기존 접수 내역이나 제출 결과가 불확실하면 재전송하지 말고 확인하세요. 실제 접수 완료를 확인한 뒤 RECEIPT ID 접수번호(영문·숫자) 또는 RECEIPT https://접수증주소 형식으로 한 줄을 남기세요. 제출 시도·대기·초안 저장을 접수 완료로 표시하지 마세요.",
        ...(run?.council?.code?.files || []).map(f=>"검증된 개발 산출물 "+f),...final.contributions.map(v=>v.role+" · "+v.body)].join("\n"),["Pickle"],{kind:"submission",key:x.id,deadline:x.deadline});
      x.submissionId=id;writeTeamJson(dir,file,state);
    }
  }
  if(dirty)writeTeamJson(dir,file,state);
  for(const x of [...state.opportunities].sort(priority)){
    if(x.councilId||Date.parse(x.deadline)-+now<x.hours*3600000)continue;
    const existing=readRuns(dir);
    if(existing.filter(r=>r.contest?.kind==="entry"&&r.council?.state==="active"&&!r.paused&&(!r.contest.deadline || Date.parse(r.contest.deadline)>+now)).length>=3)break;
    const brief=[x.title,x.url,"마감 "+x.deadline+" · 예상 "+x.hours+"시간",x.reason,
      "요강·실제 참가자격·AI 허용·필수 비용을 재검증하고 기획과 역할, 일정, 선행 의존성, 완료 기준, 제출물 형식을 독립 제안·투표로 확정한 뒤 제작하세요. Cue는 조율, Instinct는 조사, Vooy는 근거, Poke는 자료 정리, Dot은 제작, Pickle은 제출 파일과 접수 절차 검수를 우선 제안합니다. 각자 실제 파일·코드·완성 문안 등 제출 가능한 산출물을 만들고 계획만으로 제작 완료를 주장하지 마세요. 비용·자격 등 사용자 결정이 필요한 사실을 발견하면 BLOCK: 뒤에 구체적인 질문을 적으세요. 외부 제출은 최종 검증 후 전담 Pickle 단계에서 진행하며 운영 정책에 따른 사전 승인을 사용합니다."].join("\n");
    if(!existing.some(r=>r.id===x.id))launch(x.id,x.title,brief,members,{kind:"entry",key:x.id,deadline:x.deadline,latestStart:Date.parse(x.deadline)-x.hours*3600000});
    x.councilId=x.id;writeTeamJson(dir,file,state);
  }
  if((state.issue||"")!==scanIssue)editDesk(dir,s=>{s.issue=scanIssue || undefined;});
}
const browserWorkWait = 10 * 60_000;
function backgroundBrowserWork(run:ProjectRun,step:Step) {
  const round = run.council?.rounds.at(-1);
  return run.contest?.kind === "entry" && !!round &&
    ((step.roundId === round.id && ["work","revise"].includes(round.agenda)) || step.id === round.backgroundWorkStepId) &&
    step.transport === "browser" && step.status === "waiting" && !!step.started;
}

export function contestCanStart(run:ProjectRun,step:Step,runs:ProjectRun[],claimed:Set<string>,now=Date.now()){
  if (step.continuity) return !claimed.has(step.role) && !runs.some(other => other.id !== run.id &&
    contestDeadline(other.contest) > now && activeSteps(other, now).some(active =>
      active.role === step.role && !active.continuity && !active.quota && active.status !== "attention" &&
      !(active.status === "waiting" && active.started && now - Date.parse(active.started) >= 15 * 60_000)));
  if(!run.contest || step.started || step.status!=="pending")return true;
  if(contestDeadline(run.contest)<=now)return false;
  if(claimed.has(step.role))return false;
  const focus=runs.find(other=>other.contest?.kind==="entry" && !other.paused && !other.suspension && other.council?.state==="active" && (!other.contest.deadline || Date.parse(other.contest.deadline)>now));
  const round=focus?.council?.rounds.at(-1);
  const scanning = run.contest.kind === "scan";
  const ownRound = run.council?.rounds.at(-1);
  const revising = run.contest.kind === "entry" && step.role === "Dot" && ownRound?.production && ownRound.agenda === "revise";
  const allowsOverlap = (other:ProjectRun,s:Step) => (scanning || run.contest?.kind === "entry") &&
    (backgroundBrowserWork(other,s) || (other.contest?.kind === "scan" && s.role === "Instinct" &&
      s.transport === "browser" && s.status === "waiting" && !!s.started)) &&
    (!revising || other.council?.rounds.at(-1)?.agenda !== "revise") &&
    now - Date.parse(s.started!) >= browserWorkWait;
  if(run.contest.kind==="entry" && focus?.id!==run.id && round && ["work","revise"].includes(round.agenda) && !["Vooy","Poke","Dot"].includes(step.role) && focus?.stages.some(s=>s.roundId===round.id && s.role===step.role && s.status!=="done" && !s.quota && s.status!=="attention" && !s.continuity && !allowsOverlap(focus,s)))return false;
  let backgroundJobs = 0;
  for (const other of runs) {
    if(other.id===run.id||other.paused||other.suspension||contestDeadline(other.contest)<=now)continue;
    for (const s of activeSteps(other)) {
      if(s.role!==step.role||s.continuity||s.quota||s.status==="attention"||(other.contest&&s.status==="pending"&&!s.started))continue;
      if(!allowsOverlap(other,s)||(!scanning && !revising && ++backgroundJobs>=2))return false;
    }
  }
  return true;
}


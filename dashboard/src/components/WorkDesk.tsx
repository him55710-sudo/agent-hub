"use client";
import {useCallback,useEffect,useRef,useState} from "react";
import NativeChat,{type NativeChatSnapshot} from "./NativeChat";
import {MarkdownBody} from "./HubDocument";
import {participants,portrait,roleNames} from "@/lib/discussion";
import type {ActiveRole} from "@/lib/operating-guide";
import type {ProjectRun} from "@/lib/project-plan";
import type {BrowserJob} from "@/lib/browser-bridge";
import "./workdesk.css";

type Note={state:"saved"|"retry";pageId?:string};
type BrowserState={transport?:string;connected:boolean;dotUrl?:string;roles:Record<string,{ready:boolean;detail:string;url?:string}>;jobs:BrowserJob[]};
type CueState={configured:boolean;selected:boolean;paused:boolean;verifiedAt?:string};
const nativeRole=(role:string):role is "Cue"|"Pickle"|"Vooy"=>["Cue","Pickle","Vooy"].includes(role);
const stamp=(at?:string)=>at&&Number.isFinite(Date.parse(at))?new Date(at).toLocaleTimeString("ko-KR",{timeZone:"Asia/Seoul",hour:"2-digit",minute:"2-digit",second:"2-digit"}):"—";
const stepLabel={pending:"배정 대기",working:"전달 중",waiting:"회신 대기",done:"답변 확인",attention:"확인 필요"};
async function request(path:string,body?:object,signal?:AbortSignal){const response=await fetch(path,body?{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body),signal}:{cache:"no-store",signal});const value=await response.json();if(!response.ok)throw Error(value.error||"연결 상태를 확인하세요.");return value;}

function AppScreen({role,enabled}:{role:"Cue"|"Pickle"|"Vooy";enabled:boolean}){
 const [live,setLive]=useState(true),[frame,setFrame]=useState<{url:string;at:string;packageName:string}>(),[issue,setIssue]=useState("실제 앱 화면을 확인하고 있습니다."),[opening,setOpening]=useState(false),[revision,setRevision]=useState(0);
 const ownedUrl=useRef<string|undefined>(undefined);
 useEffect(()=>()=>{if(ownedUrl.current)URL.revokeObjectURL(ownedUrl.current);},[]);
 useEffect(()=>{
  let active=true,reading=false,timer:ReturnType<typeof setTimeout>|undefined;const controller=new AbortController();
  async function read(){if(reading)return;reading=true;let delay=3500;try{if(!live||!enabled||document.hidden)return;const response=await fetch(`/api/android-preview?role=${role}`,{cache:"no-store",signal:controller.signal});if(!response.ok){const value=await response.json();if(active){setIssue(value.error||"실제 앱 화면을 확인하세요.");if(response.status!==429){setFrame(undefined);if(ownedUrl.current)URL.revokeObjectURL(ownedUrl.current);ownedUrl.current=undefined;}}delay=response.status===429?3000:7000;return;}const blob=await response.blob();if(!active)return;const next=URL.createObjectURL(blob),previous=ownedUrl.current;ownedUrl.current=next;setFrame({url:next,at:response.headers.get("X-Agent-Hub-Captured-At")||new Date().toISOString(),packageName:response.headers.get("X-Agent-Hub-Package")||""});setIssue("");if(previous)URL.revokeObjectURL(previous);}catch(error){if(active)setIssue((error as Error).message);}finally{reading=false;if(active&&live&&enabled)timer=setTimeout(read,delay);}}
  void read();const visible=()=>{if(!document.hidden){if(timer)clearTimeout(timer);void read();}};document.addEventListener("visibilitychange",visible);
  return()=>{active=false;controller.abort();if(timer)clearTimeout(timer);document.removeEventListener("visibilitychange",visible);};
 },[role,live,enabled,revision]);
 async function open(){setOpening(true);setIssue("");try{await request("/api/android-bridge",{action:"capture",role});setRevision(value=>value+1);}catch(error){setIssue((error as Error).message);}finally{setOpening(false);}}
 return <div className="desk-app-screen"><div className="desk-screen-tools"><span className={"desk-live-indicator"+(live?" is-live":"")}>{live?"실제 기기 화면":"화면 갱신 중지"}</span><button type="button" aria-pressed={live} onClick={()=>setLive(value=>!value)}>{live?"갱신 중지":"갱신 재개"}</button></div>
  <div className="desk-screen-stage">{frame?<img src={frame.url} alt={`현재 BlueStacks의 실제 ${role} 앱 화면`}/>:<div className="desk-screen-empty"><svg width="44" height="44" viewBox="0 0 44 44" fill="none" aria-hidden="true"><rect x="9" y="3" width="26" height="38" rx="6" stroke="currentColor" strokeWidth="1.5"/><path d="M18 7h8M19 36h6" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/></svg><b>{role} 실제 앱</b><p>{issue||"실제 앱을 열어 화면을 확인하세요."}</p><button type="button" disabled={opening} onClick={()=>void open()}>{opening?"앱 여는 중…":`${role} 앱 열기`}</button></div>}</div>
  {frame&&<footer className="desk-screen-caption"><span>{stamp(frame.at)} 화면</span><button type="button" disabled={opening} onClick={()=>void open()}>앱 다시 열기</button></footer>}
  {frame&&issue&&<p className="desk-status-note" role="status">{issue}</p>}
 </div>;
}

function ServiceChat({role,runs,ready,onRefresh}:{role:ActiveRole;runs:ProjectRun[];ready:boolean;onRefresh:()=>Promise<void>}){
 const [body,setBody]=useState(""),[busy,setBusy]=useState(false),[issue,setIssue]=useState("");const attempt=useRef<{id:string;body:string}|undefined>(undefined),locked=useRef(false),log=useRef<HTMLDivElement>(null);
 useEffect(()=>{try{setBody(sessionStorage.getItem("autoss:service-draft:"+role)||"");}catch{}},[role]);
 const turns=runs.flatMap(run=>run.mode==="connected"?run.stages.filter(step=>step.role===role).map(step=>({run,step})):[]).sort((a,b)=>Date.parse(a.step.started||a.run.at)-Date.parse(b.step.started||b.run.at)).slice(-12);
 const last=turns.at(-1)?.step;useEffect(()=>{if(log.current)log.current.scrollTop=log.current.scrollHeight;},[last?.id,last?.result,last?.nativeReply]);
 async function send(event:React.FormEvent){
  event.preventDefault();const brief=body.trim();if(!brief||locked.current||!ready)return;locked.current=true;setBusy(true);setIssue("");
  try{
   if(attempt.current?.body!==brief){let stored;try{stored=JSON.parse(sessionStorage.getItem("autoss:desk-attempt:"+role)||"null");}catch{}attempt.current=stored?.body===brief&&typeof stored.id==="string"?stored:{id:crypto.randomUUID(),body:brief};try{sessionStorage.setItem("autoss:desk-attempt:"+role,JSON.stringify(attempt.current));}catch{}}
   await request("/api/projects",{action:"start",id:attempt.current!.id,project:"hub",mode:"connected",roles:[role],brief});setBody("");attempt.current=undefined;
   try{sessionStorage.removeItem("autoss:service-draft:"+role);sessionStorage.removeItem("autoss:desk-attempt:"+role);}catch{}await onRefresh();
  }catch(error){setIssue((error as Error).message);}finally{locked.current=false;setBusy(false);}
 }
 return <div className="desk-service-chat"><div className="desk-service-log" ref={log} aria-live="polite">{!turns.length&&<div className="desk-chat-empty"><b>{role}에게 첫 요청을 보내세요</b><p>실제 서비스의 답변이 이곳에 이어집니다.</p></div>}{turns.map(({run,step})=><article key={step.id} className="desk-service-turn"><div className="desk-bubble is-owner"><small>나 · {stamp(step.started||run.at)}</small><p>{run.turns?.find(turn=>turn.id===step.turnId)?.brief||run.brief}</p></div><div className="desk-bubble"><small>{role} · {stepLabel[step.status]}</small>{step.result?<MarkdownBody text={step.result}/>:step.nativeReply?<MarkdownBody text={step.nativeReply}/>:<p>{step.detail||"전달 대기"}</p>}<a href={`#room/${run.id}`}>대화와 근거 보기 →</a></div></article>)}</div>
  {!ready&&<p className="desk-inline-help"><a href="#services">{role==="Cue"?"Cue 웹훅 연결":role==="Poke"?"Poke API 연결":"Dot 웹 · Instinct WhatsApp 연결"} 설정 →</a></p>}
  <form onSubmit={event=>void send(event)}><label htmlFor={`desk-message-${role}`}>{role}에게 보낼 내용</label><textarea id={`desk-message-${role}`} value={body} maxLength={2000} onChange={event=>{setBody(event.target.value);try{sessionStorage.setItem("autoss:service-draft:"+role,event.target.value);}catch{}}} required placeholder="실제 서비스에 맡길 일을 입력하세요."/><button type="submit" className="desk-primary" disabled={!ready||busy||!body.trim()}>{busy?"전달 중…":`${role}에게 보내기`}</button>{issue&&<p role="alert" className="desk-error">{issue}</p>}</form>
 </div>;
}

function Progress({saved,sent,replied,note,detail}:{saved:boolean;sent:boolean;replied:boolean;note?:Note;detail?:string}){const stages=[{label:"Hub에 요청 저장",done:saved},{label:"실제 앱·채널 전송 확인",done:sent},{label:"에이전트의 실제 답변",done:replied},{label:"Notion 자동 기록",done:replied&&note?.state==="saved"}];const next=stages.findIndex(stage=>!stage.done);return <><ol className="desk-progress">{stages.map((stage,index)=><li key={stage.label} className={stage.done?"is-done":index===next&&saved?"is-current":""}><span aria-hidden="true">{stage.done?<svg width="13" height="13" viewBox="0 0 16 16" fill="none"><path d="m3 8 3 3 7-7" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/></svg>:index+1}</span><div><b>{stage.label}</b><small>{stage.done?"확인됨":index===next&&saved?"대기 중":""}</small></div></li>)}</ol>{detail&&<p className="desk-status-note">{detail}</p>}{note?.state==="retry"&&<p className="desk-status-note">Notion 연결 복구 후 자동으로 다시 기록합니다.</p>}{replied&&note?.state==="saved"&&note.pageId&&<a className="desk-record-link" href={`https://www.notion.so/${note.pageId.replaceAll("-","")}`} target="_blank" rel="noreferrer">Notion 기록 열기 ↗</a>}</>;}

export default function WorkDesk({role,runs,notes,photos,pokeConfigured,onRefresh}:{role:ActiveRole;runs:ProjectRun[];notes:Record<string,Note>;photos?:Record<string,string>;pokeConfigured:boolean;onRefresh:()=>Promise<void>}){
 const [android,setAndroid]=useState<NativeChatSnapshot>(),[browser,setBrowser]=useState<BrowserState>(),[pane,setPane]=useState("chat"),[narrow,setNarrow]=useState(false),[wide,setWide]=useState(false),[ratio,setRatio]=useState("balanced");
 const [cue,setCue]=useState<CueState>(),[cueIssue,setCueIssue]=useState("");
 const capture=useCallback((value:NativeChatSnapshot)=>setAndroid(value),[]);
 useEffect(()=>{const query=matchMedia("(max-width:1100px)");const update=()=>setNarrow(query.matches);update();query.addEventListener("change",update);return()=>query.removeEventListener("change",update);},[]);
 useEffect(()=>{setPane("chat");},[role]);
 useEffect(()=>{let active=true,pending=false;const controller=new AbortController();async function read(){if(pending||document.hidden)return;pending=true;try{const value=await request("/api/browser-bridge",undefined,controller.signal);if(active)setBrowser(value);}catch{}finally{pending=false;}}void read();const timer=setInterval(read,6000);return()=>{active=false;controller.abort();clearInterval(timer);};},[]);
 useEffect(()=>{if(role!=="Cue")return;let active=true,pending=false;const controller=new AbortController();async function read(){if(pending||document.hidden)return;pending=true;try{const value=await request("/api/cue-webhook",undefined,controller.signal);if(active){setCue(value);setCueIssue("");}}catch{if(active){setCue(undefined);setCueIssue("Cue 전달 경로를 확인하지 못했습니다. 연결 설정을 확인하세요.");}}finally{pending=false;}}void read();const timer=setInterval(read,6000);return()=>{active=false;controller.abort();clearInterval(timer);};},[role]);
 const native=nativeRole(role)&&!(role==="Cue"&&cue?.selected),jobs=android?.jobs.filter(job=>job.role===role)||[],job=jobs.at(-1);
 const serviceTurns=runs.flatMap(run=>run.mode==="connected"?run.stages.filter(step=>step.role===role).map(step=>({run,step})):[]).sort((a,b)=>Date.parse(a.step.started||a.run.at)-Date.parse(b.step.started||b.run.at));
 const service=serviceTurns.at(-1),step=service?.step,browserJob=browser?.jobs.find(candidate=>candidate.id===step?.browserJobId);
 const ready=role==="Cue"&&cue?.selected?cue.configured&&!cue.paused:native?!!(android?.connected&&android.config.apps[role]?.send):role==="Poke"?pokeConfigured:!!browser?.roles[role]?.ready;
 const transport=role==="Cue"&&cue?.selected?"인증 웹훅 → 실제 Cue · Lago → 결과 메일":native?"로컬 ADB → 실제 앱":role==="Poke"?"Poke API → Notion 회신":(browser?.transport==="ego"?"ego → ":"")+(role==="Dot"?"개인 Dot 웹 대화":"Instinct WhatsApp");
 const note=native&&job?android?.notes?.[job.id]:step?notes[step.id]:undefined;
 const serviceReplied=!!(step?.cueWebhookReply||step?.cueWebhookIncoming||step?.browserReply||step?.notionReply||step?.messengerReply||(step?.status==="done"&&!step.result?.startsWith("오너가 확인한 인계문")&&step.replies?.length));
 const original=step?.cueWebhookReply?.body||step?.browserReply?.body||step?.notionReply?.body||step?.messengerReply?.body||step?.nativeReply;
 const source=(step?.cueWebhookReply?`https://mail.google.com/mail/u/0/#all/${step.cueWebhookReply.threadId}`:undefined)||step?.browserReply?.url||(step?.notionReply?`https://www.notion.so/${step.notionReply.pageId.replaceAll("-","")}`:undefined)||browser?.roles[role]?.url||(role==="Dot"?browser?.dotUrl:role==="Instinct"?"https://web.whatsapp.com/":undefined);
 const recent=native?jobs.slice(-6).reverse().map(item=>({id:item.id,at:item.at,label:item.state==="reply"?"답변 확인":item.state==="submitted"?"앱 전송 확인":item.state==="prepared"?"앱 원문 입력 확인":item.state==="sending"?"전달 중":"상태 확인 필요",body:item.body})):serviceTurns.slice(-6).reverse().map(({run,step:item})=>({id:item.id,at:item.started||run.at,label:stepLabel[item.status],body:run.turns?.find(turn=>turn.id===item.turnId)?.brief||run.brief}));
 if(role==="Cue"&&!cue)return <section className="workdesk"><p role="status">{cueIssue||"Cue의 실제 전달 경로를 확인하고 있습니다."}</p><a href="#services">Cue 연결 설정 →</a></section>;
 return <section className={"workdesk"+(wide?" is-expanded":"")} data-ratio={ratio} aria-label="실제 에이전트 3분할 작업 화면">
  <header className="desk-toolbar"><div><span className="desk-eyebrow">ACTUAL AGENT WORKSPACE</span><h2>대화와 실행을 한 화면에서</h2></div><div className="desk-layout-tools"><label>화면 비율<select value={ratio} onChange={event=>setRatio(event.target.value)}><option value="balanced">균등하게</option><option value="chat">대화 넓게</option><option value="screen">앱 화면 넓게</option></select></label><button type="button" aria-pressed={wide} onClick={()=>setWide(value=>!value)}>{wide?"메뉴 표시":"넓게 보기"}</button></div></header>
  <nav className="desk-agent-strip" aria-label="대화할 실제 에이전트">{participants.map(agent=><a key={agent} href={`#desk/${agent}`} aria-current={role===agent?"page":undefined}><img src={photos?.[agent]||portrait(agent)} alt=""/><span><b>{agent}</b><small>{roleNames[agent]}</small></span>{role===agent&&<span className="desk-selected-dot"/>}</a>)}</nav>
  <div className="desk-route"><b>실제 {role}{role==="Cue"?" · Lago":""}</b><span>{transport}</span><span className={"desk-connection"+(ready?" is-ready":"")}>{role==="Cue"&&cue?.selected?(cue.paused?"새 전송 일시정지":cue.verifiedAt?"실제 왕복 기록 있음":"웹훅 등록 · 실제 회신 대기"):ready?(native?"앱 연결 확인":role==="Poke"?"API 키 연결":browser?.transport==="ego"?"ego 등록 · 전송 전 확인":"실제 대화 연결"):native?"앱 연결 확인 중":role==="Poke"?"API 연결 필요":"브라우저 연결 필요"}</span></div>
  <nav className="desk-mobile-tabs" aria-label="작업 영역">{[["chat","대화"],["screen","실제 화면"],["progress","진행·기록"]].map(([value,label])=><button type="button" key={value} aria-pressed={pane===value} onClick={()=>setPane(value)}>{label}</button>)}</nav>
  <div className="desk-grid"><section className="desk-pane desk-chat-pane" data-active={pane==="chat"}><header className="desk-pane-heading"><span className="desk-pane-number">01</span><h3>{role}와 대화</h3><small>실제 서비스</small></header><div className="desk-pane-content">{native?<NativeChat key={role} role={role} compact onSnapshot={capture}/>:<ServiceChat key={role} role={role} ready={ready} runs={runs} onRefresh={onRefresh}/>}</div></section>
   <section className="desk-pane desk-source-pane" data-active={pane==="screen"}><header className="desk-pane-heading"><span className="desk-pane-number">02</span><h3>{native?"실제 앱 화면":"실제 서비스 원문"}</h3>{source&&!native&&<a href={source} target="_blank" rel="noreferrer">원본 열기 ↗</a>}</header><div className="desk-pane-content">{native&&nativeRole(role)?<AppScreen key={role} role={role} enabled={!narrow||pane==="screen"}/>:<div className="desk-original">{original?<><small>실제 {role} · {stamp(step?.cueWebhookReply?.at||step?.browserReply?.at||step?.notionReply?.at||step?.finished)}</small><MarkdownBody text={original}/></>:<div className="desk-chat-empty"><b>{ready?"실제 회신 대기":`${role} 대화 연결 필요`}</b><p>{role==="Cue"?"웹훅의 접수 응답과 별도로, 같은 요청 번호의 실제 결과 메일을 기다립니다.":role==="Poke"?"Poke가 남긴 실제 Notion 회신을 표시합니다.":browser?.roles[role]?.detail||"기존 로그인된 실제 대화를 먼저 지정하세요."}</p><a href="#services">연결 설정 열기 →</a></div>}</div>}</div></section>
   <aside className="desk-pane desk-progress-pane" data-active={pane==="progress"}><header className="desk-pane-heading"><span className="desk-pane-number">03</span><h3>진행·기록</h3></header><div className="desk-progress-body"><h4>최근 요청</h4><Progress saved={!!(native?job:step)} sent={native?!!job&&["submitted","reply"].includes(job.state):!!(step?.cueWebhookDelivery?.acceptedAt||step?.cueWebhookReply||browserJob?.outgoing||step?.threadId||step?.pokeDelivery==="accepted")} replied={native?job?.state==="reply":serviceReplied} note={note} detail={native?job?.detail:step?.detail}/>
    <div className="desk-recent"><h4>요청 이력 <span>{recent.length}</span></h4>{!recent.length&&<p className="desk-status-note">보낸 요청과 실제 회신 상태가 여기에 남습니다.</p>}{recent.map(item=><details key={item.id}><summary><span>{item.label}</span><time>{stamp(item.at)}</time></summary><p>{item.body}</p><small>요청 번호 {item.id}</small></details>)}</div><a className="desk-settings-link" href="#services">연결·자동 수신 설정 →</a></div></aside>
  </div>
 </section>;
}

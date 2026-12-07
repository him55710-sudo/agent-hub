"use client";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from "react";
import TelegramConnection from "./TelegramConnection";
import AgentConversations from "./AgentConversations";
import MobileNavigation from "./MobileNavigation";
import RemoteConnection from "./RemoteConnection";
import CloudPokeRoom from "./CloudPokeRoom";
import CompanyDesk from "./CompanyDesk";
import ProjectChecklist from "./ProjectChecklist";
import { workspaceOverview, type WorkspaceOverview } from "@/lib/project-checklist";
import { ActualScreens } from "./ActivityDesk";
import PokeConnection from "./PokeConnection";
import KirioRoom from "./KirioRoom";
import QuestionInbox, {useQuestions,unread} from "./QuestionInbox";
import "./questions.css";
import {FileConversation,SourceRoomList} from "./SourceRooms";
import type {SourceRoom} from "@/lib/project-library";
import {FolderIndex,FolderRoom,SessionList} from "./ProjectFolders";
import ProjectArchive from "./ProjectArchive";
import ProjectShelf from "./ProjectShelf";
import {projectChoices} from "@/lib/project-plan";
import type {Folder} from "@/lib/project-library";
import UsageSignals from "./UsageSignals";
import { participants, portrait } from "@/lib/discussion";
import { AGENTS } from "@/lib/agents";
import { MAX_ITEMS, TEAM_DRAFT_KEY, TEAM_NOTION_HUB } from "@/lib/constants";
import { instinctDraftUrl, teamMailRoute, TEAM_CHANNELS, usesTeamInbox } from "@/lib/team-channels";
import { deliveryStatus, latestTeamMail } from "@/lib/team-mail-status";
import type { AgentKey, LocalJob, TeamFeed, TeamMail, TeamTask } from "@/lib/types";
import type { Delivery } from "@/lib/team-inbox";
import HubDocument, { MarkdownBody, notionId, type HubDoc } from "./HubDocument";
import AgentEvidence from "./AgentEvidence";
import MessengerReplies from "./MessengerReplies";
import OperationsDesk from "./OperationsDesk";
import { RoomComposer, ProjectActivity, RunConversation } from "./DiscussionRoom";
import { isWorkspaceTask, type ProjectRun } from "@/lib/project-plan";
import { WorkCalendar } from "./WorkCalendar";
import WorkOutputs from "./WorkOutputs";
import { StudioOverview } from "./StudioOverview";
import InstinctContact from "./InstinctContact";
import AgentNotes from "./AgentNotes";
import PickleHandoff from "./PickleHandoff";
import LiveWorkspace from "./LiveWorkspace";
import NativeServices from "./NativeServices";
import NativeChat from "./NativeChat";
import WorkDesk from "./WorkDesk";
import "./hub.css";
import "./studio.css";
import "./discussion.css";
import "./library.css";
import "./orchestration.css";
import "./mobile.css";
import type { Preferences } from "@/lib/project-lifecycle";
import { codexRoleLabel } from "@/lib/codex-roles";

type Job = LocalJob & { prompt:string; answer?:string };
type Notion = { connected:boolean; syncing:boolean; detail?:string; source?:string };
type MailTurn = { id:string; sent:boolean; from:string; at:string; body:string };
type Channel = "mail" | "codex" | "poke" | "telegram" | "whatsapp";
type Item = { id:string; role:AgentKey|"미배정"; participants?:AgentKey[]; title:string; status:string; time:string; kind:"mail"|"codex"|"notion"|"delivery"; link:string };
const labels: Record<LocalJob["status"],string> = { queued:"대기",running:"작업 중",completed:"완료",failed:"실패",blocked:"보류",interrupted:"중단" };
const profiles:Record<string,{label:string;color:string;pos:[number,number]}> = {
  Cue:{label:"배정·조율",color:"#b6b5ff",pos:[25,18]}, Instinct:{label:"기회 탐색",color:"#ffb28d",pos:[74,18]},
  Vooy:{label:"근거 검증",color:"#f4ce77",pos:[87,50]}, Pickle:{label:"최종 검수",color:"#a3dc92",pos:[73,83]},
  Poke:{label:"알림 전달",color:"#efaece",pos:[26,83]}, Dot:{label:"코드·제작",color:"#8bccee",pos:[12,50]},
};
const names: AgentKey[] = participants;
const mailWaiting = (status: string) => status === "회신 대기" || status === "Cue 회신";
const statusOf = (items:Item[],role:AgentKey) => items.find(i=>i.role===role && (mailWaiting(i.status) || ["작업 중","대기","발송 확인 중"].includes(i.status)))?.status;
const setRoute = (route:string) => { window.location.hash = route; };
function stamp(at?:string|null) {
  const d = at ? new Date(at) : null;
  return d && !isNaN(+d) ? new Intl.DateTimeFormat("ko-KR",{month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit",timeZone:"Asia/Seoul"}).format(d) : "—";
}
async function api(path:string, data?:object) {
  const r = await fetch(path,data?{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(data),cache:"no-store"}:{cache:"no-store"});
  const value = await r.json();
  if (!r.ok) throw new Error(value.error || "요청을 처리하지 못했습니다.");
  return value;
}

function MailNotionLink({ threadId, tasks }: { threadId: string; tasks: TeamTask[] }) {
  const [taskUrl, setTaskUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<{ alreadyLinked: boolean; title: string; url: string }>();

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!taskUrl || busy) return;
    setBusy(true);
    setError("");
    try {
      setResult(await api("/api/workspace", { action: "linkNotionTask", threadId, taskUrl }));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return <details className="ops-card mail-notion-link">
    <summary>Notion 작업에 Gmail 링크 추가</summary>
    <form onSubmit={submit}>
      <label>Notion 작업
        <select required disabled={busy} value={taskUrl} onChange={e => { setTaskUrl(e.target.value); setError(""); setResult(undefined); }}>
          <option value="">작업을 선택하세요</option>
          {tasks.map(task => <option key={task.url} value={task.url}>{task.title}</option>)}
        </select>
      </label>
      <small>선택한 작업에 Gmail 원본 링크를 추가합니다.</small>
      <button className="ops-primary" disabled={!taskUrl || busy}>{busy ? "링크 확인 중…" : "링크 추가"}</button>
      {error && <small role="alert">{error}</small>}
      {result && <p role="status">{result.alreadyLinked ? "이미 연결된 스레드입니다." : "Notion 작업에 링크를 추가했습니다."} <a href={result.url} target="_blank" rel="noreferrer">{result.title} ↗</a></p>}
    </form>
  </details>;
}

function Avatar({role,photos,internal=false}:{role:string;photos:Record<string,string>;internal?:boolean}) {
  if(internal)return <span className="hub-avatar" aria-hidden="true">✳</span>;
  const src = photos[role] || portrait(role);
  return <span className="hub-avatar" style={{"--agent-color":profiles[role]?.color} as CSSProperties}>{src ? <img src={src} alt=""/> : <span>●</span>}</span>;
}
function MapPanel({items,photos,channel}:{items:Item[];photos:Record<string,string>;channel:Channel}) {
  items=items.filter(item=>channel==="codex"?item.kind==="codex":item.kind!=="codex");
  const [highlight,setHighlight]=useState<AgentKey>();
  const pokeChannel = channel === "poke" || channel === "telegram";
  const relayed = (role: AgentKey) => channel === "mail" && Boolean(teamMailRoute(role).handoff);
  const visible = (role: AgentKey) => pokeChannel ? role === "Poke" :
    !highlight || role === highlight || (role === "Cue" && relayed(highlight));
  function routeLabel(role: AgentKey) {
    if (pokeChannel) return role === "Poke" ? (channel === "poke" ? "Poke Inbound API" : "Telegram 초안") : "팀 역할";
    if (channel === "codex") return "로컬 Codex";
    if (relayed(role)) return "Cue 경유";
    return usesTeamInbox(role) ? "팀 Gmail 받은편지함" : "전용 메일";
  }
  const mapLabel = pokeChannel
    ? (channel === "poke" ? "Agent Hub → Poke Inbound API → Telegram" : "Agent Hub → Poke Telegram 초안")
    : highlight
      ? `Agent Hub → ${relayed(highlight) ? "Cue → " : ""}${channel==="codex"?codexRoleLabel(highlight):highlight} · ${profiles[highlight].label}`
      : channel === "mail" ? "Gmail · 실선은 직접 전달, 점선은 Cue 경유" : "Codex · 여섯 역할에 직접 배정";
  return <section className="hub-map"><header><div><span className="kicker">TEAM MAP</span><h2>팀 연결도</h2></div><span className="map-count">6개 역할</span></header>
    <div className="map-space"><svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">{names.map(r=><line key={r} x1={relayed(r)?profiles.Cue.pos[0]:50} y1={relayed(r)?profiles.Cue.pos[1]:50} x2={profiles[r].pos[0]} y2={profiles[r].pos[1]} style={{opacity:visible(r)?0.9:0.12,strokeDasharray:relayed(r)?"3 4":undefined}} className={(statusOf(items,r)?"working ":"")+(relayed(r)?"via":"direct")}/>)}</svg>
    <div className="map-core"><img src="/brand/autoss.webp" alt=""/><b>autoss</b></div>
    {names.map(role=><button key={role} className="map-node" onFocus={()=>setHighlight(role)} onBlur={()=>setHighlight(undefined)} onMouseEnter={()=>setHighlight(role)} onMouseLeave={()=>setHighlight(undefined)} title={profiles[role].label+" · "+routeLabel(role)+(statusOf(items,role)?" · "+statusOf(items,role):"")} onClick={()=>setRoute(channel==="codex"?"live":"agent/"+role)} style={{left:profiles[role].pos[0]+"%",top:profiles[role].pos[1]+"%"}}><Avatar role={role} photos={photos} internal={channel==="codex"}/><b>{channel==="codex"?codexRoleLabel(role):role}</b>{statusOf(items,role) && <i/>}</button>)}</div>
    <footer>{mapLabel}</footer></section>;
}
function RecordList({items,limit}:{items:Item[];limit?:number}) {
  return <div className="hub-rows">{items.slice(0,limit).map(i=><button key={i.kind+i.id} className="hub-row" onClick={()=>setRoute(i.link)}>
    <span className={"channel-icon "+i.kind}>{i.kind==="notion"?"N":i.kind==="codex"?"✳":"✉"}</span>
    <span className="row-main"><b>{i.title}</b><small>{i.participants?.length?i.participants.map(role=>i.kind==="codex"?codexRoleLabel(role):role).join(" · "):i.kind==="codex"?codexRoleLabel(i.role):i.role} · {i.kind==="codex"?"Codex 내부 작업":i.kind==="notion"?"Notion":"Gmail"} · {stamp(i.time)}</small></span>
    <span className={"status "+(["완료","회신 도착"].includes(i.status)?"okay":"")}>{i.status}</span><span className="chev">›</span></button>)}
    {!items.length && <p className="hub-empty">아직 이곳에 기록된 작업이 없습니다.</p>}</div>;
}

export default function HubWorkspace({ remoteAccount }: { remoteAccount?: string } = {}) {
  const [path,setPath]=useState("command"), [jobs,setJobs]=useState<Job[]>([]), [sent,setSent]=useState<Delivery[]>([]);
  const [section, id] = path.split("/");
  const screenWall=section==="screens";
  const lightweight = section === "cloud" || section === "command" || section === "checklist" || section === "direct";
  const [feed,setFeed]=useState<TeamFeed>(), [notion,setNotion]=useState<Notion>(), [connection,setConnection]=useState<{ready:boolean;detail:string;usageState?:string}>({ready:false,detail:"Codex 확인 중"});
  const [instinctChatUrl,setInstinctChatUrl]=useState<string>();
  const [dotChatUrl, setDotChatUrl] = useState<string>();
  const [pokeConfigured, setPokeConfigured] = useState(false);
  const [photos,setPhotos]=useState<Record<string,string>>({}),[mailIssue,setMailIssue]=useState(""),[loadError,setLoadError]=useState("");
  const [channel,setChannel]=useState<Channel>(),[text,setText]=useState(""),[target,setTarget]=useState("AUTO");
  const [preferences,setPreferences]=useState<Preferences>({});
  const [runs,setRuns]=useState<ProjectRun[]>([]);
  const [overview,setOverview]=useState<WorkspaceOverview>();
  const [projectNotes,setProjectNotes]=useState<Record<string,{state:"saved"|"retry";pageId?:string}>>({});
  const [runsIssue,setRunsIssue]=useState("");
  const [runsReady,setRunsReady]=useState(false);
  const [sourceRooms,setSourceRooms]=useState<SourceRoom[]>([]);
  const [customFolders,setCustomFolders]=useState<Folder[]>([]);
  const questions=useQuestions();
  const [folderFilters,setFolderFilters]=useState({term:"",status:"",cadence:""});
  const [agentTab,setAgentTab]=useState("screen");
  const [direct,setDirect]=useState(false);
  const [pokeSignal,setPokeSignal]=useState<{state:string;at:string}>();
  const readRuns=useCallback(async()=>{
    const isCurrentView=()=>{
      const view=location.hash.slice(1).split("/")[0] || "command";
      return view!=="screens" && lightweight === (view==="command" || view==="checklist" || view==="direct");
    };
    try {
      const data=await api("/api/projects"+(lightweight?"?view=overview":""));
      if(!isCurrentView())return;
      if(lightweight)setOverview(Array.isArray(data.activeIds)?data:workspaceOverview(data.runs));
      else {setRuns(data.runs);setRunsReady(true);}
      setProjectNotes(data.notes||{});setPreferences(data.preferences||{});setCustomFolders(data.folders||[]);setSourceRooms(data.sources||[]);setRunsIssue("");
    } catch {if(isCurrentView())setRunsIssue("프로젝트 기록에 연결하지 못했습니다.");}
  },[lightweight]);
  useEffect(()=>{
    if(screenWall||location.hash.slice(1).split("/")[0]==="screens")return;
    let pending=false,active=true;
    async function poll(){if(pending||!active||document.hidden)return;pending=true;try{await readRuns();}finally{pending=false;}}
    setRunsIssue("");void poll();const timer=setInterval(poll,lightweight?10000:5000);document.addEventListener("visibilitychange",poll);
    return ()=>{active=false;clearInterval(timer);document.removeEventListener("visibilitychange",poll);};
  },[readRuns,screenWall]);
  const [phase,setPhase]=useState(""),[error,setError]=useState(""),[filter,setFilter]=useState("전체"),[search,setSearch]=useState("");
  const [notice, setNotice] = useState("");
  const [turns,setTurns]=useState<MailTurn[]>([]),[doc,setDoc]=useState<HubDoc>(),[detailError,setDetailError]=useState("");
  const textBox=useRef<HTMLTextAreaElement>(null), writing=useRef(false), photoFile=useRef<HTMLInputElement>(null);
  const activeAgent=section==="agent" && names.includes(id as AgentKey) ? id as AgentKey : undefined;
  const configuredProfileUrl = TEAM_CHANNELS.find((channel) => channel.agent === activeAgent)?.url;
  const profileUrl = activeAgent === "Dot" ? dotChatUrl ?? configuredProfileUrl : activeAgent === "Instinct" ? instinctChatUrl ?? configuredProfileUrl : configuredProfileUrl;
  const running=jobs.filter(j=>j.status==="running"||j.status==="queued").length;
  const recordIssues=useRef<Record<string,string>>({});
  const refresh=useCallback(async (full=true)=>{
    const [local,team,box]=await Promise.allSettled([api("/api/local-jobs?view=workspace"),full?api("/api/team-feed"):null,full?api("/api/workspace"):null]);
    if(local.status==="fulfilled"){setJobs(local.value.jobs);setConnection(local.value.connection);}
    if(team.status==="fulfilled"&&team.value){setFeed(team.value.feed);setNotion(team.value.notion);setDotChatUrl(team.value.dotChatUrl);setInstinctChatUrl(team.value.instinctChatUrl);setPokeConfigured(team.value.pokeConfigured === true);setPokeSignal(team.value.pokeSignal);}
    if(box.status==="fulfilled"&&box.value){setSent(box.value.deliveries);setMailIssue(box.value.mail.issue || "");}
    for (const [name,result] of [["대화·작업 기록",local],["Notion·회신 기록",team],["발송 기록",box]] as const) {
      if (result.status==="rejected") recordIssues.current[name]=result.reason instanceof Error ? result.reason.message : "연결을 확인해 주세요.";
      else if (result.value) delete recordIssues.current[name];
    }
    setLoadError(Object.entries(recordIssues.current).map(([name,message])=>name+" · "+message).join("\n"));
  },[]);
  useEffect(()=>{
    const go=()=>{setAgentTab(["screen","rooms","questions","records","channels"].includes(location.hash.split("/")[2]) ? location.hash.split("/")[2] : "screen");setPath(location.hash.slice(1)||"command");setError("");setNotice("");setChannel(value=>value==="codex"?value:undefined);setSearch("");setFilter("전체");setText("");setTarget("AUTO");setTurns([]);setDoc(undefined);setDetailError("");};
    go();window.addEventListener("hashchange",go);
    try {setPhotos(JSON.parse(localStorage.getItem("autoss:portraits:user-v1")||"{}"));
      const draft=sessionStorage.getItem(TEAM_DRAFT_KEY);
      if(draft){setDirect(true);const d=JSON.parse(draft);setText(d.message||"");setChannel(d.channel==="codex"?"codex":"mail");if(names.includes(d.target))setTarget(d.target);sessionStorage.removeItem(TEAM_DRAFT_KEY);}
    }catch{}
    return()=>window.removeEventListener("hashchange",go);
  },[]);
  useEffect(()=>{
    if(lightweight||screenWall||location.hash.slice(1).split("/")[0]==="screens")return;
    let ticks=0,active=true,busy=false;
    const poll=async()=>{if(!active||busy||document.hidden)return;busy=true;try{await refresh(ticks++%3===0);}finally{busy=false;}};
    void poll();const timer=setInterval(()=>void poll(),3000);document.addEventListener("visibilitychange",poll);
    return ()=>{active=false;clearInterval(timer);document.removeEventListener("visibilitychange",poll);};
  },[refresh,lightweight,screenWall]);
  useEffect(()=>{
    if(!id || !["mail","doc"].includes(section))return;
    let active=true,busy=false;
    const read=async()=>{if(busy||document.hidden)return;busy=true;try {
      const result=await api("/api/workspace?"+(section==="doc"?"page":"thread")+"="+encodeURIComponent(id));
      if(active){if(section==="doc")setDoc(result.document);else setTurns(result.messages);setDetailError("");}
    }catch(e){if(active)setDetailError((e as Error).message);}finally{busy=false;}};
    void read();const timer=setInterval(()=>void read(),30000);return()=>{active=false;clearInterval(timer);};
  },[id,section]);
  const focusMail=section==="mail"?path.split("/")[2]:undefined;
  useEffect(()=>{if(focusMail&&turns.some(t=>t.id===focusMail))document.getElementById("message-"+focusMail)?.scrollIntoView({block:"nearest"});},[focusMail,turns.length]);
  const items=useMemo(()=>{
    const out:Item[]=[], seen=new Set<string>();
    for(const j of jobs){const key=j.chatId||j.id;if(seen.has(key))continue;seen.add(key);out.push({id:key,role:j.role,title:j.topic||j.prompt?.split("\n")[0]||j.requestRtId,status:labels[j.status],time:j.updatedAt,kind:"codex",link:"chat/"+key});}
    const latestDelivery = new Map<string, Delivery>();
    const orderedDeliveries = [...sent].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
    for (const delivery of orderedDeliveries) {
      if (delivery.threadId && !latestDelivery.has(delivery.threadId)) latestDelivery.set(delivery.threadId, delivery);
    }
    const mailThreads = new Map<string, TeamMail[]>();
    for (const mail of feed?.mail ?? []) {
      if (!mail.threadId) continue;
      const thread = mailThreads.get(mail.threadId);
      if (thread) thread.push(mail);
      else mailThreads.set(mail.threadId, [mail]);
    }
    for (const [threadId, messages] of mailThreads) {
      const delivery = latestDelivery.get(threadId);
      const role = delivery?.role ?? messages[0].role ?? "Cue";
      const result = latestTeamMail(messages, delivery, role);
      if (!result || seen.has(threadId)) continue;
      seen.add(threadId);
      const { latest, status } = result;
      const title = delivery?.topic || latest.subject.replace(/^(?:re:\s*)?(?:\[[^\]]+\]\s*)+/i, "") || latest.subject;
      out.push({ id: threadId, role, title, status, time: latest.at, kind: "mail", link: "mail/" + threadId });
    }
    for (const delivery of orderedDeliveries) {
      if (delivery.threadId && seen.has(delivery.threadId)) continue;
      if (delivery.threadId) seen.add(delivery.threadId);
      out.push({ id: delivery.id, role: delivery.role, title: delivery.topic, status: deliveryStatus(delivery),
        time: delivery.at, kind: delivery.threadId ? "mail" : "delivery",
        link: delivery.threadId ? "mail/" + delivery.threadId : "delivery/" + delivery.id });
    }
    return out.sort((a, b) => Date.parse(b.time) - Date.parse(a.time));
  },[jobs,feed,sent]);
  const tasks:Item[]=useMemo(()=>(feed?.tasks||[]).map(t=>({id:t.url,role:names.find(r=>t.role?.toLowerCase().includes(r.toLowerCase())) || "미배정",participants:names.filter(r=>t.role?.toLowerCase().includes(r.toLowerCase())),title:t.title,status:t.state||"미지정",time:t.deadline,kind:"notion",link:"doc/"+notionId(t.url)})),[feed]);
  const workTasks = useMemo(()=>(feed?.tasks || []).filter(isWorkspaceTask),[feed]);
  const folders=useMemo(()=>{const all=projectChoices(workTasks,customFolders);for(const r of runs)if(!all.some(f=>f.id===r.project))all.push({id:r.project,title:r.title,match:"",goal:r.title,stages:[]});return all;},[workTasks,customFolders,runs]);
  const selectedFolder=folders.find(f=>f.id===id);
  const localChat=section==="chat"?jobs.filter(j=>(j.chatId||j.id)===id).reverse():[];
  const thread=section==="mail"?items.find(i=>i.link===path):undefined;
  const delivery=section==="delivery"?sent.find(d=>d.id===id):undefined;
  const role=activeAgent||localChat[0]?.role||thread?.role||delivery?.role;
  const isChat=section==="chat"||section==="mail";
  const agent=AGENTS.find(a=>a.key===role);
  const nativeAgent=activeAgent==="Cue"||activeAgent==="Pickle"||activeAgent==="Vooy"?activeAgent:undefined;
  const selected=(role||target) as AgentKey|"AUTO";
  const defaultChannel = selected === "Instinct" ? "whatsapp" : selected === "Poke" ? "telegram" : "mail";
  const actualChannel = section === "chat" ? "codex" : section === "mail" ? "mail" : channel ?? defaultChannel;
  const whatsAppDraft = actualChannel === "whatsapp" && selected === "Instinct" ? instinctDraftUrl(instinctChatUrl, text) : undefined;
  const canUsePoke = selected === "Poke" && pokeConfigured;
  const route = selected === "AUTO" ? undefined : teamMailRoute(selected);
  const mailHint = section === "mail"
    ? "기존 Gmail 스레드에 회신"
    : selected === "Dot"
      ? "공모전 협업 요청 · Dot의 기존 Gmail 자동 점검"
      : route && selected !== "AUTO" && usesTeamInbox(selected)
        ? `팀 Gmail 받은편지함 · [TO:${selected}]`
        : route ? `${route.handoff ? "Cue 경유" : "직접 전달"} · ${route.recipient}` : "담당자별 팀 Gmail 경로로 전달";
  const dismiss=()=>{setRoute("home");if(path==="home")textBox.current?.focus();};
  async function submit(e:FormEvent){
    e.preventDefault();if(!text.trim()||writing.current)return;writing.current=true;setError("");setNotice("");const message=text.trim();let resolved=selected;
    try{
      if (actualChannel === "whatsapp") {
        if (!whatsAppDraft) throw new Error("Instinct의 원본·연동에서 WhatsApp 연락처를 확인해 주세요.");
        window.open(whatsAppDraft, "_blank", "noopener,noreferrer");
        setNotice("WhatsApp에서 초안을 확인하고 전송하세요.");
        return;
      }
      if (actualChannel === "telegram") {
        if (selected !== "Poke") throw new Error("Telegram 초안은 Poke를 선택해서 열 수 있습니다.");
        setPhase("Windows에서 Poke 초안 여는 중…");
        const result = await api("/api/team-feed/poke", { action:"telegram-draft", message });
        setNotice(result.message);
        return;
      }
      if (actualChannel === "poke") {
        if (!canUsePoke) throw new Error("연동 화면에서 Poke V2 키를 확인해 주세요.");
        setPhase("Poke API로 요청을 보내는 중…");
        const result = await api("/api/team-feed/poke", { message });
        setNotice(result.message + " Telegram 대화에서 답장을 확인하세요.");
        setText("");
        return;
      }
      if(resolved==="AUTO"){setPhase("Codex가 담당자를 고르는 중…");resolved=(await api("/api/workspace",{action:"route",message})).role;}
      let uuid=crypto.randomUUID() as string;let dest:string;
      if(actualChannel==="mail"){
        const sig=JSON.stringify([path,resolved,message]);
        try{const prev=JSON.parse(sessionStorage.getItem("hub:pending-mail")||"null");if(prev?.sig===sig)uuid=prev.id;
          sessionStorage.setItem("hub:pending-mail",JSON.stringify({sig,id:uuid}));}catch{}
      }
      if(actualChannel==="codex"){
        setPhase(resolved+"에게 작업을 맡기는 중…");const chatId=section==="chat"?id:uuid;
        await api("/api/local-jobs",{target:resolved,message,chatId,topic:localChat[0]?.topic||message.split("\n")[0].slice(0,65)});dest="chat/"+chatId;
      }else{
        setPhase(resolved+" 팀 메일 발송 중…");
        const result=await api("/api/workspace",{action:"send",id:uuid,role:resolved,message,threadId:section==="mail"?id:undefined,topic:thread?.title||message.split("\n")[0].slice(0,65)});
        dest="mail/"+result.delivery.threadId;
      }
      if(actualChannel==="mail")sessionStorage.removeItem("hub:pending-mail");
      setText("");await refresh();setRoute(dest);
      if(section==="mail"&&dest===path){const r=await api("/api/workspace?thread="+id);setTurns(r.messages);}
    }catch(e){setError((e as Error).message);await refresh();}finally{setPhase("");writing.current=false;}
  }
  function chooseAgent(value: string) {
    setTarget(value);
    setNotice("");
    if (channel !== "codex") setChannel(undefined);
  }
  async function photo(file?:File) {
    if(!file||!role)return;
    let url="";
    try{if(file.size>8_000_000)throw new Error("8MB 이하의 이미지를 선택해 주세요.");url=URL.createObjectURL(file);
      const img=new Image();img.src=url;await img.decode();const canvas=document.createElement("canvas");canvas.width=canvas.height=160;
      const size=Math.min(img.width,img.height);canvas.getContext("2d")?.drawImage(img,(img.width-size)/2,(img.height-size)/2,size,size,0,0,160,160);
      const all={...photos,[role]:canvas.toDataURL("image/png")};localStorage.setItem("autoss:portraits:user-v1",JSON.stringify(all));setPhotos(all);
    }catch(e){setError((e as Error).message);}finally{if(url)URL.revokeObjectURL(url);}
  }
  const composer=<form className="hub-compose" onSubmit={submit}>
    <div className="compose-top"><span className="compose-star">✳</span><h2>{isChat?"대화 이어가기":activeAgent?activeAgent+"에게 요청":"어떤 일을 맡길까요?"}</h2></div>
    <textarea ref={textBox} aria-label="요청 내용" maxLength={MAX_ITEMS.dispatchMessage} value={text} onChange={e=>setText(e.target.value)} placeholder={isChat?"같은 주제로 메시지를 이어가세요…":"예: 이번 공모전의 참가 자격을 검토해 줘"} required/>
    <div className="compose-controls">{!role && <select aria-label="담당자" value={target} onChange={e=>chooseAgent(e.target.value)}><option value="AUTO">✧ AI 자동 배정</option>{names.map(r=><option key={r} value={r}>{actualChannel==="codex"?codexRoleLabel(r):r}</option>)}</select>}
    {!isChat && <select aria-label="실행 채널" value={actualChannel} onChange={e=>{setChannel(e.target.value as Channel);setNotice("");}}>
      <option value="mail">팀 Gmail</option><option value="codex">Codex 내부 역할</option>
      {selected === "Instinct" ? <option value="whatsapp">WhatsApp 초안</option> : null}
      {selected === "Poke" ? <option value="telegram">Telegram 초안</option> : null}
      {canUsePoke || channel === "poke" ? <option value="poke" disabled={!canUsePoke}>Poke Inbound API</option> : null}
    </select>}
    <button className="send" disabled={!!phase || !text.trim() || (actualChannel === "whatsapp" && !whatsAppDraft) || (actualChannel === "codex" && !connection.ready) || (actualChannel === "poke" && !canUsePoke)}>
      {phase ? "처리 중…" : actualChannel === "whatsapp" ? "WhatsApp에 초안 열기 ↗" : actualChannel === "telegram" ? "Telegram에 초안 열기 ↗" : actualChannel === "poke" ? "Poke API 호출 ↗" : actualChannel === "mail" ? "메일 보내기 ↗" : "작업 맡기기 ↗"}
    </button></div>
    <small className="compose-note" aria-live="polite">{phase || notice || (actualChannel === "codex" ? connection.detail : actualChannel === "whatsapp" ? (instinctChatUrl ? "Instinct와의 WhatsApp 대화에서 초안을 확인하고 전송합니다." : <a href="#agent/Instinct/records">WhatsApp 연락처 연결 →</a>) : actualChannel === "telegram" ? "Telegram Desktop에서 발송 전 초안을 확인합니다." : actualChannel === "poke" ? "Poke Inbound API · 기존 Telegram 대화" : mailHint)}</small>
    {error&&<p className="hub-alert" role="alert">{error}</p>}</form>;
  const term=search.trim().toLowerCase();
  const filtered=[...items,...tasks.filter(isWorkspaceTask)].filter(i=>(!activeAgent||i.role===activeAgent||i.participants?.includes(activeAgent))&&(section!=="tasks"||!id||encodeURIComponent(i.status)===id)&&(filter==="전체"||i.kind===filter)&&(!term||(i.title+" "+i.role+" "+i.status).toLowerCase().includes(term)));
  const selectedState=tasks.find(task=>encodeURIComponent(task.status)===id)?.status;
  const room=runs.find(r=>r.id===id);
  const roomRole=participants.find(r=>r===id);
  const openRoom=(id:string)=>{void readRuns();setRoute("room/"+id);};
  const acceptRun=(run:ProjectRun)=>{
    setRuns(previous=>[run,...previous.filter(item=>item.id!==run.id)]);
    setRoute((run.council?"kirio/":"room/")+run.id);
  };
  const sourceParent=isChat?runs.find(r=>r.stages.some(s=>section==="mail"?s.threadId===id:s.id===id||s.previousAttempts?.includes(id))):undefined;
  const assignedIds=new Set(runs.flatMap(r=>r.stages.flatMap(s=>[s.id,s.threadId,...(s.previousAttempts||[])])));
  const agentThreads:SourceRoom[]=activeAgent?items.filter(i=>i.role===activeAgent&&(i.kind==="mail"||i.kind==="codex")&&!assignedIds.has(i.id)).map(i=>({kind:i.kind==="mail"?"mail":"chat",project:sourceRooms.find(s=>s.id===i.id)?.project||"",id:i.id,at:i.time,title:i.title,role:i.role})):[];
  const unreadCount=unread(questions.feed?.items);
  const folderUnread=unread(questions.feed?.items.filter(i=>i.project===id));
  const agentUnread=unread(questions.feed?.items.filter(i=>i.role===activeAgent));
  const commandNav=[...(remoteAccount?[["cloud","☁","서버 대화"]]:[]),["command","ϟ","명령 실행"],["services","⚙","서비스 설정"],["room","◌","팀 대화"],["direct","⇄","직접 협업"],["folders","▱","프로젝트"],["checklist","☑","프로젝트 체크리스트"],["screens","◉","AI 팀"],["archive/records","◷","활동 기록"],["questions","◇","결정 센터"]];
  useEffect(()=>{if(path==="command/decisions")document.getElementById("company-decisions")?.scrollIntoView({block:"center"});},[path]);
  const viewTitle=section==="cloud"?"서버 대화":section==="direct"?"에이전트 직접 협업":section==="checklist"?"프로젝트 체크리스트":section==="telegram"?"Telegram 연결":section==="command"?"명령 실행":section==="screens"?"AI 팀 · 실제 화면":section==="kirio"?"Kirio 팀 작업실":section==="desk"?"3분할 작업":section==="services"?"서비스 설정":section==="live"?"Codex 개발 작업실":section==="questions"?"확인 요청":section==="folder"?(selectedFolder?.title||"프로젝트"):section==="folders"?"프로젝트 폴더":section==="archive"?"기록 센터":section==="room"?(room?"프로젝트 대화":"팀 대화"):section==="map"?"팀 연결도":section==="calendar"?"작업 캘린더":section==="outputs"?"제작물":section==="projects"?"프로젝트 협업":section==="home"?"팀 워크스페이스":activeAgent?activeAgent:section==="tasks"?"작업 보드":section==="notion"||section==="doc"?"Notion 문서":thread?.title||localChat[0]?.topic||delivery?.topic||"대화";
  return <div className={"hub-shell simple-sidebar"+(section==="command"?" company-shell":"")+(section==="screens"?" screen-shell":"")}><aside className="hub-side"><button className="hub-brand" onClick={()=>setRoute("command")}><img className="brand-logo" src="/brand/autoss.webp" alt=""/>Kirio</button>
    <div className="side-cap">워크스페이스</div><nav className="side-nav">{commandNav.map(([route,icon,label])=><button className={(path===route||route==="folders"&&section==="folder")?"selected":""} key={route} onClick={()=>setRoute(route)}><span>{icon}</span>{label}</button>)}</nav>
    <div className="company-project-nav"><div className="side-cap">프로젝트</div>{folders.filter(f=>f.id==="kirio-contest"||runs.some(r=>r.project===f.id)).slice(0,4).map(f=><a href={"#folder/"+f.id} key={f.id}><i/>{f.title}</a>)}<a href="#folders">전체 프로젝트 ↗</a></div>
    <div className="side-bottom"><a href="#archive/records">팀 원본 기록</a><a href="#telegram">Telegram 연결</a><span><i className={connection.ready?"online":""}/> {connection.ready?"Codex 연결됨":"Codex 연결 확인 중"}</span></div></aside>
    <MobileNavigation title={viewTitle} projects={folders} cloudAvailable={Boolean(remoteAccount)}/>
    <main className={"hub-main"+(section==="desk"?" desk-main":"")}><div className="crumb"><span>autoss</span> / {isChat?"대화":section==="agent"?"에이전트":section==="home"?"홈":viewTitle}</div>
    {section!=="checklist"&&<header className={"hub-heading"+(section==="folder"?" folder-heading":"")}><div><span className="kicker">{activeAgent?"AGENT PROFILE":isChat?"CONVERSATION":section==="tasks"?"TASK BOARD":section==="calendar"?"CALENDAR":section==="outputs"?"LIBRARY":["notion","doc"].includes(section)?"DOCUMENTS":"WORKSPACE"}</span><h1>{viewTitle}</h1></div>{section==="home"&&<span className="hub-day">{new Intl.DateTimeFormat("ko-KR",{month:"long",day:"numeric",weekday:"short",timeZone:"Asia/Seoul"}).format(new Date())}</span>}</header>}
    {remoteAccount && section!=="cloud" && <RemoteConnection account={remoteAccount}/>}
    {!remoteAccount && section==="services" && <RemoteConnection/>}
    {section==="folders"&&<a className="folder-back" href="#projects">프로젝트 실행 관리 →</a>}
    {!lightweight&&loadError&&<p className="hub-alert">{loadError}</p>}{!lightweight&&mailIssue&&<p className="hub-alert">{mailIssue}</p>}
    {section!=="checklist"&&section!=="cloud"&&runsIssue&&<p className="hub-alert" role="status">{runsIssue}</p>}
    {section==="cloud"&&remoteAccount&&<CloudPokeRoom/>}
    {section==="command"&&<CompanyDesk overview={overview} photos={photos} remoteAccount={remoteAccount} onAccepted={acceptRun}/>}
    {section==="checklist"&&<ProjectChecklist runs={overview?.runs||[]} notes={projectNotes} ready={Boolean(overview)} issue={runsIssue} reload={readRuns}/>}
    {!lightweight&&<UsageSignals runs={runs} connection={connection} poke={pokeSignal} mail={feed?.mail || []} role={activeAgent}/>}
    {section==="questions"&&<QuestionInbox state={questions} folders={folders}/>}
    {section==="folders"&&<FolderIndex filters={folderFilters} changeFilters={setFolderFilters} tasks={workTasks} preferences={preferences} sources={sourceRooms} folders={folders} runs={runs} onChange={readRuns}/>}
    {section==="folder"&&(selectedFolder?<FolderRoom questionCount={folderUnread} questionPanel={<QuestionInbox key={id} state={questions} folders={folders} project={id}/>} preferences={preferences} sources={sourceRooms} key={id} folder={selectedFolder} tab={path.split("/")[2]||"rooms"} focusRole={participants.find(p=>p===path.split("/")[3])} folders={folders} runs={runs} tasks={workTasks} feed={feed} pokeConfigured={pokeConfigured} onRefresh={readRuns}/>:<p className="library-empty">{feed&&runsReady?"프로젝트를 찾을 수 없습니다.":"프로젝트를 불러오는 중…"}</p>)}
    {section==="archive"&&<ProjectArchive key={id} section={id||"records"} runs={runs} feed={feed}/>}
    {section==="room"&&room&&questions.feed?.items.some(q=>q.runId===room.id)&&<details className="simple-disclosure"><summary>이 대화에서 받은 확인 요청</summary><QuestionInbox state={questions} folders={folders} runId={room.id}/></details>}
    {section==="room"&&(room?<RunConversation pokeConfigured={pokeConfigured} key={room.id} run={room} focus={path.split("/")[2]} tasks={workTasks} onRefresh={()=>void readRuns()}/>:id&&!roomRole?<p className="hub-empty">{runsReady?"이 대화를 찾을 수 없습니다.":"대화를 불러오는 중…"}</p>:<><RoomComposer folders={customFolders} pokeConfigured={pokeConfigured} key={roomRole || "new"} tasks={workTasks} initialRole={roomRole} onSent={openRoom}/><SessionList runs={runs} grouped/></>)}
    {section==="kirio"&&<KirioRoom runs={runs} notes={projectNotes} ready={runsReady} error={runsIssue} onRefresh={readRuns} selectedId={id} photos={photos}/>}
    {section==="telegram"&&<TelegramConnection/>}
    {section==="screens"&&<ActualScreens photos={photos}/>}
    {section==="services"&&<NativeServices/>}
    {section==="direct"&&<AgentConversations folders={folders} selectedSession={id}/>}
    {section==="desk"&&<WorkDesk role={participants.find(agent=>agent===id)||"Cue"} runs={runs} notes={projectNotes} photos={photos} pokeConfigured={pokeConfigured} onRefresh={readRuns}/>}
    {section==="live"&&<LiveWorkspace/>}
    {section==="projects"&&<><ProjectActivity runs={runs}/><OperationsDesk feed={feed}/></>}
    {section==="map"&&<MapPanel items={items} photos={photos} channel={channel ?? "mail"}/>}
    {section==="calendar"&&<WorkCalendar tasks={workTasks}/>}
    {section==="outputs"&&<><ProjectShelf folders={folders} runs={runs}/><details className="simple-disclosure"><summary>중간 결과와 기존 자료</summary><WorkOutputs feed={feed} jobs={jobs} runs={runs}/></details></>}
    {section==="home"&&<>{unreadCount>0&&<a className="question-link" href="#questions">안 읽은 에이전트 확인 요청 {unreadCount}개 ›</a>}<FolderIndex tasks={workTasks} preferences={preferences} sources={sourceRooms} compact folders={folders} runs={runs} onChange={readRuns}/><a className="question-link" href="#live">Codex 개발 작업실 열기 →</a><div className="assistant-band"><div className="composer-mode"><button aria-pressed={!direct} onClick={()=>setDirect(false)}>팀 대화</button><button aria-pressed={direct} onClick={()=>setDirect(true)}>채널별 요청</button></div>{direct?composer:<RoomComposer folders={customFolders} pokeConfigured={pokeConfigured} tasks={workTasks} onSent={openRoom}/>}</div>
      <div className="home-counts"><div className="summary-strip"><div><b>{feed ? running : "—"}</b><small>Codex 진행</small></div><div><b>{feed ? items.filter(i=>mailWaiting(i.status)).length : "—"}</b><small>메일 회신 대기</small></div><button onClick={()=>setRoute("outputs")}><small>제작물 열기 ↗</small></button></div></div><StudioOverview tasks={workTasks} ready={!!feed} photos={photos}/>
      <div className="section-title"><h2>최근 작업</h2><button onClick={()=>setRoute("tasks")}>전체 보기 →</button></div><details className="simple-disclosure"><summary>최근 작업 기록 펼치기</summary><RecordList items={items} limit={7}/></details></>}
    {activeAgent&&agent&&<><div className="agent-banner agent-identity"><Avatar role={activeAgent} photos={photos}/><div><b>{activeAgent==="Dot"?"ChatGPT Dot · ":""}{agent.role}</b><p>{agent.output}</p></div>{profileUrl && <a className="profile-source" href={profileUrl} target="_blank" rel="noreferrer">{activeAgent==="Dot"?"Dot 대화 열기":"원래 앱 열기"} ↗</a>}<a className="profile-source" href={"#room/"+activeAgent}>팀 대화에서 호출</a><button onClick={()=>photoFile.current?.click()}>사진 변경</button><input hidden type="file" accept="image/png,image/jpeg,image/webp" ref={photoFile} onChange={e=>void photo(e.target.files?.[0])}/></div><nav className="project-tabs">{[["screen","실제 화면"],["rooms","대화방"],["channels","채널별 요청"],["questions","확인 요청"+(agentUnread?" "+agentUnread:"")],["records","원본·연동"]].map(([k,l])=><button key={k} aria-pressed={agentTab===k} onClick={()=>setRoute("agent/"+activeAgent+"/"+k)}>{l}</button>)}</nav>{agentTab==="screen"&&activeAgent!=="Muse"&&<ActualScreens key={activeAgent} photos={photos} only={activeAgent}/>} {activeAgent==="Poke"&&agentTab==="channels"&&<div className="company-poke-config"><PokeConnection/></div>}{nativeAgent&&(agentTab==="rooms"||agentTab==="channels")&&<NativeChat key={nativeAgent} role={nativeAgent}/>} {agentTab==="rooms"&&<><header className="library-heading"><h2>{activeAgent}의 프로젝트 대화방</h2><a href={"#room/"+activeAgent}>＋ 새 대화</a></header><SessionList role={participants.find(p=>p===activeAgent)} runs={runs} grouped/>{Array.from(new Set(agentThreads.map(t=>t.project))).map(pid=><section key={pid}><div className="library-heading"><h2>{folders.find(f=>f.id===pid)?.title||"프로젝트 미지정"} · 채널 대화</h2></div><SourceRoomList rooms={agentThreads.filter(t=>t.project===pid)}/></section>)}</>}{agentTab==="channels"&&!nativeAgent&&composer}</>}
    {(activeAgent==="Poke"||activeAgent==="Instinct")&&agentTab!=="screen"&&agentTab!=="questions"&&<MessengerReplies key={"messenger-"+activeAgent} role={activeAgent}/>}
    {activeAgent&&agentTab==="questions"&&<QuestionInbox key={activeAgent} state={questions} role={activeAgent} folders={folders}/>}
    {agentTab==="records"&&activeAgent==="Instinct"&&<InstinctContact url={instinctChatUrl} onSaved={setInstinctChatUrl}/>}
    {agentTab==="records"&&(activeAgent==="Pickle"||activeAgent==="Vooy")&&<AgentNotes key={activeAgent} role={activeAgent} tasks={workTasks}/>}
    {agentTab==="records"&&activeAgent==="Pickle"&&<PickleHandoff tasks={workTasks} onDraft={body=>{setAgentTab("channels");setChannel("mail");setText(body);textBox.current?.focus();}}/>}
    {section==="tasks"&&id&&<p className="filter-state">{selectedState || "작업 상태"} <a href="#tasks">필터 해제 ×</a></p>}
    {(section==="tasks"||activeAgent&&agentTab==="records")&&<><div className="section-title"><h2>{activeAgent?"담당 주제":"주제별 작업"}</h2><input aria-label="주제 검색" placeholder="주제 검색" value={search} onChange={e=>setSearch(e.target.value)}/></div><div className="hub-tabs">{[["전체","전체"],["mail","메일"],["codex","Codex"],["notion","Notion"]].map(([v,l])=><button key={v} aria-pressed={filter===v} onClick={()=>setFilter(v)}>{l}</button>)}</div><RecordList items={filtered}/></>}
    {isChat&&<><div className="chat-meta"><button onClick={()=>role&&setRoute("agent/"+role)}>← {role||"담당자"}</button><span>{section==="mail"?"Gmail 실제 스레드":"로컬 Codex 대화"}</span>{section==="mail"&&<a href={"https://mail.google.com/mail/u/0/#all/"+id} target="_blank" rel="noreferrer">Gmail ↗</a>}</div>
      {sourceParent?<a className="folder-back" href={"#folder/"+sourceParent.project}>‹ {sourceParent.title}</a>:<FileConversation key={path} kind={section==="mail"?"mail":"chat"} id={id} folders={folders} sources={sourceRooms} onRefresh={readRuns}/>}
      {section === "mail" && turns.length > 0 && feed?.tasks.length ? <MailNotionLink key={id} threadId={id} tasks={feed.tasks}/> : null}
      <div className="turn-list">{section==="mail"?(turns.length?turns.map(t=><article id={"message-"+t.id} className={"turn "+(t.sent?"mine":"")+(path.split("/")[2]===t.id?" question-focus":"")} key={t.id}><small>{t.sent?"보낸 메일":t.from} · {stamp(t.at)}</small><p>{t.body}</p></article>):<p className="hub-empty">{detailError||"메일 본문을 불러오는 중…"}</p>):localChat.map(j=><div key={j.id}><article className="turn mine"><small>나 · {stamp(j.createdAt)}</small><p>{j.prompt}</p></article><article className="turn"><small>{codexRoleLabel(j.role)} · {labels[j.status]}</small>{j.answer?<MarkdownBody text={j.answer}/>:<p>{j.detail||labels[j.status]}</p>}</article></div>)}</div>{composer}</>}
    {activeAgent&&agentTab==="records"&&activeAgent!=="Muse"&&<AgentEvidence key={activeAgent} role={activeAgent} feed={feed} jobs={jobs} focusId={path.split("/")[3]}/>}
    {activeAgent&&agentTab==="records"&&<details className="db-list role-rt"><summary>Notion에서 주고받은 팀 메시지</summary>{(feed?.messages||[]).filter(m=>m.from===activeAgent||m.to.includes(activeAgent)).reverse().map(m=><article key={m.rtId} className="turn"><small>{m.rtId} · {m.relayedBy ? m.relayedBy+" 전달 · " : "원문 표기 · "}{m.from} → {m.to.join(", ")} · {m.at}</small><p>{m.body}</p></article>)}</details>}
    {section==="delivery"&&delivery&&<article className="hub-paper"><h2>{delivery.role} · 메일 발송 기록</h2><p>{delivery.body}</p><p>{delivery.detail||"Gmail 발송 상태를 확인하고 있습니다."}</p></article>}
    {(section==="notion"||section==="doc")&&<><div className="notion-status"><span><i className={notion?.source&&!notion.detail?"online":""}/>{notion?.syncing?"원본 확인 중":notion?.detail||((notion?.source||"저장본")+" · "+stamp(feed?.document?.at))}</span>{section==="doc"?<button onClick={()=>setRoute("notion")}>← 라운드테이블</button>:<><button onClick={()=>setRoute("doc/"+TEAM_NOTION_HUB)}>Notion 운영 허브 열기</button><a href="#archive/connections">연동 관리</a></>}</div>
      {section==="notion"&&<details className="db-list"><summary>작업 데이터베이스 <b>{tasks.length}</b></summary><RecordList items={tasks}/></details>}
      {(section==="doc"?doc:feed?.document)?<HubDocument doc={(section==="doc"?doc:feed?.document)!} onPage={id=>setRoute("doc/"+id)} onPrepare={source=>{
        const roleText=source.fields?.find(([key])=>key==="담당 역할")?.[1] || "";
        const first=names.find(r=>roleText.includes(r));
        const message="작업 요청: "+source.title+"\n원하는 결과: \n원본: "+source.url+"\n\n참고 자료:\n"+source.markdown;
        sessionStorage.setItem(TEAM_DRAFT_KEY,JSON.stringify({channel:"codex",target:first,message:message.slice(0,MAX_ITEMS.dispatchMessage)}));window.location.assign("/");
      }}/>:<p className="hub-empty">{detailError||notion?.detail||"Notion 원본을 불러오는 중…"}</p>}</>}
    </main></div>;
}

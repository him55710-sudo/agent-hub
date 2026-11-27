"use client";
import {useCallback,useEffect,useRef,useState,type FormEvent} from "react";
import {members,sealed} from "@/lib/kirio";
import {portrait} from "@/lib/discussion";
import {activeSteps,stageState,type ProjectRun} from "@/lib/project-plan";
import "./agent-screens.css";

type Role=(typeof members)[number];
type Frame={url:string;at:string;source:string};
const timestamp=(at:string)=>new Date(at).toLocaleTimeString("ko-KR",{timeZone:"Asia/Seoul",hour:"2-digit",minute:"2-digit",second:"2-digit"});
async function api(path:string,body?:object,signal?:AbortSignal){
  const response=await fetch(path,{...(body?{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)}:{}),cache:"no-store",signal});
  const data=await response.json();
  if(!response.ok)throw Error(data.error||"연결을 확인해 주세요.");
  return data;
}
function DirectMessage({role,onSent}:{role:Role;onSent:()=>void}){
  const [body,setBody]=useState(""),[busy,setBusy]=useState(false),[notice,setNotice]=useState("");
  const attempt=useRef<{id:string;body:string} | undefined>(undefined),locked=useRef(false);
  useEffect(()=>{try{setBody(sessionStorage.getItem("kirio:wall:draft:"+role)||"");}catch{}},[role]);
  async function send(event:FormEvent){
    event.preventDefault();
    const text=body.trim();if(!text||locked.current)return;
    locked.current=true;setBusy(true);setNotice("");
    if(attempt.current?.body!==text)attempt.current={id:crypto.randomUUID(),body:text};
    try{
      await api("/api/projects",{action:"start",id:attempt.current.id,project:"hub",mode:"connected",contextKind:"personal",roles:[role],brief:text});
      setBody("");try{sessionStorage.removeItem("kirio:wall:draft:"+role);}catch{}attempt.current=undefined;
      setNotice(role+" 요청 접수 · 실제 전송과 회신을 확인 중");onSent();
    }catch(e){setNotice((e as Error).message);}
    finally{locked.current=false;setBusy(false);}
  }
  return <div className="wall-compose-wrap">
    <form className="wall-compose" onSubmit={send}>
      <textarea aria-label={role+"에게 메시지"} placeholder={role+"에게 메시지…"} rows={1} maxLength={2000} value={body} onChange={e=>{setBody(e.target.value);try{sessionStorage.setItem("kirio:wall:draft:"+role,e.target.value);}catch{}}}
        onKeyDown={e=>{if(e.key==="Enter"&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();e.currentTarget.form?.requestSubmit();}}}/>
      <button aria-label={role+"에게 보내기"} disabled={busy||!body.trim()}>{busy?"…":"↑"}</button>
    </form>
    {notice&&<p className="wall-send-status" role="status">{notice}</p>}
  </div>;
}
export default function AgentScreens({only}:{only?:Role;photos?:Record<string,string>}){
  const [frames,setFrames]=useState<Partial<Record<Role,Frame>>>({}),[issues,setIssues]=useState<Partial<Record<Role,string>>>({});
  const [runs,setRuns]=useState<ProjectRun[]>([]),[live,setLive]=useState(true),[selected,setSelected]=useState<Role>(),
    [columns,setColumns]=useState(3),[fit,setFit]=useState(false),[capturing,setCapturing]=useState<Role>();
  const root=useRef<HTMLElement>(null),busy=useRef(false),urls=useRef(new Map<Role,string>()),cursor=useRef(0),mounted=useRef(true);
  const [replyView,setReplyView]=useState<Partial<Record<Role,boolean>>>({});
  const refreshRuns=useCallback(async()=>{try{const data=await api("/api/projects");if(mounted.current)setRuns(data.runs);}catch{}},[]);
  const capture=useCallback(async(role:Role,activate=true)=>{
    if(busy.current)return;busy.current=true;setCapturing(role);
    let error="";
    try{
      if(activate)try{await api("/api/service-screen",{role},AbortSignal.timeout(35000));}catch(e){error=(e as Error).message;}
      const response=await fetch("/api/service-screen?role="+role,{cache:"no-store",signal:AbortSignal.timeout(10000)});
      if(!response.ok){if(!activate)return;const data=await response.json();throw Error(error||data.error);}
      const blob=await response.blob();if(!mounted.current)return;
      const url=URL.createObjectURL(blob),old=urls.current.get(role);urls.current.set(role,url);
      if(old)URL.revokeObjectURL(old);
      setFrames(v=>({...v,[role]:{url,at:response.headers.get("X-Agent-Hub-Captured-At")||"",source:decodeURIComponent(response.headers.get("X-Agent-Hub-Source")||"")}}));
      setIssues(v=>({...v,[role]:error}));
    }catch(e){if(mounted.current)setIssues(v=>({...v,[role]:(e as Error).message}));}
    finally{busy.current=false;if(mounted.current)setCapturing(undefined);}
  },[]);
  useEffect(()=>{
    mounted.current=true;void refreshRuns();
    const timer=setInterval(()=>{if(!document.hidden)void refreshRuns();},6000);
    return()=>{mounted.current=false;clearInterval(timer);for(const url of urls.current.values())URL.revokeObjectURL(url);urls.current.clear();};
  },[refreshRuns]);
  useEffect(()=>{
    let disposed=false;
    async function restore(){for(const role of only?[only]:members){if(disposed)return;await capture(role,false);}}
    void restore();return()=>{disposed=true;};
  },[capture,only]);
  useEffect(()=>{
    let disposed=false,timer:ReturnType<typeof setTimeout>;
    async function next(){
      if(disposed)return;
      if(!document.hidden&&live)await capture(only||selected||members[cursor.current++%members.length]);
      if(!disposed)timer=setTimeout(next,1600);
    }
    void next();return()=>{disposed=true;clearTimeout(timer);};
  },[live,only,selected,capture]);
  async function fullscreen(){
    try{if(document.fullscreenElement)await document.exitFullscreen();else await root.current?.requestFullscreen();}catch{}
  }
  useEffect(()=>{
    function key(e:KeyboardEvent){
      if((e.target as HTMLElement).closest("input,textarea,select,[contenteditable]"))return;
      if(e.key.toLowerCase()==="f"){e.preventDefault();void fullscreen();}
      if(e.key.toLowerCase()==="l")setColumns(c=>c===3?2:3);
      if(e.key.toLowerCase()==="r"){e.preventDefault();void capture(only||selected||members[cursor.current++%members.length]);}
      if(e.key==="Escape")setSelected(undefined);
    }
    window.addEventListener("keydown",key);return()=>window.removeEventListener("keydown",key);
  },[only,selected,capture]);
  const visible=only?[only]:selected?[selected]:members;
  return <section ref={root} className={"agent-wall"+(only?" wall-inline":"")+(selected?" wall-focused":"")} style={{"--wall-columns":String(columns)} as React.CSSProperties} aria-label="여섯 에이전트 화면">
    <header className="wall-toolbar"><a href="#command" className="wall-brand"><img src="/brand/autoss.webp" alt=""/>Kirio <span>/ AI 팀</span></a>
      <span className="wall-count">{(only?[only]:members).filter(role=>frames[role]).length}/{only?1:6} 화면 수신</span>
      <nav><button onClick={()=>setLive(v=>!v)} aria-pressed={live}>{live?"갱신 중":"갱신 중지"}</button>
      <button onClick={()=>setFit(v=>!v)} aria-pressed={fit}>{fit?"전체 화면":"화면 채우기"}</button>
      {!only&&<button onClick={()=>{setSelected(undefined);setColumns(c=>c===3?2:3);}}>L · {columns===3?"2열":"3열"}</button>}
      <button onClick={()=>void fullscreen()}>F · 전체화면</button><a href="#telegram">Telegram</a><a href="#command" aria-label="작업실로 돌아가기">✕</a></nav>
    </header>
    <div className="wall-grid" data-single={visible.length===1}>
      {visible.map(role=>{
        const frame=frames[role],work=runs.flatMap(run=>activeSteps(run).map(step=>({run,step}))).find(x=>x.step.role===role);
        const latest=runs.flatMap(run=>run.stages.filter(s=>s.role===role&&s.result&&!sealed(run,s)).map(step=>({step,at:step.finished||run.at}))).sort((a,b)=>b.at.localeCompare(a.at))[0];
        return <article key={role} className={"wall-pane"+(work?" wall-working":"")}>
          <header><img src={portrait(role)} alt=""/><a href={"#agent/"+role}>{role}</a><span className="wall-state">{work?stageState(work.step):"대기"}</span>
            <time title={frame?.source}>{frame?.at?timestamp(frame.at):"수신 대기"}</time>
            <button title={role+" 화면 새로고침"} aria-label={role+" 화면 새로고침"} disabled={!!capturing} onClick={()=>void capture(role)}>{capturing===role?"…":"↻"}</button>
            <button title="회신 원문" aria-label={role+" 회신 원문"} onClick={()=>setReplyView(v=>({...v,[role]:!v[role]}))}>☰</button>
            {!only&&<button aria-label={role+" 화면 확대"} onClick={()=>setSelected(selected?undefined:role)}>⤢</button>}
          </header>
          <div className={"wall-viewport"+(fit?" wall-fit":"")}>
            {replyView[role]?<div className="wall-reply"><small>최근 실제 회신</small><p>{latest?.step.result||"수신된 회신이 없습니다."}</p><a href={"#desk/"+role}>대화 기록 열기 ↗</a></div>:
              frame?<img src={frame.url} alt={role+" 실제 화면"}/>:<div className="wall-placeholder"><img src={portrait(role)} alt=""/><span>{capturing===role?"화면 연결 중…":"화면 수신 대기"}</span><button onClick={()=>void capture(role)} disabled={!!capturing}>화면 연결</button></div>}
            {issues[role]&&<details className="wall-warning"><summary>{frame?"최근 화면 표시 · 갱신 대기":"연결 확인 필요"}</summary><p>{issues[role]}</p><a href="#services">연결 설정 ↗</a></details>}
          </div>
          <DirectMessage role={role} onSent={()=>{void refreshRuns();}}/>
        </article>;
      })}
    </div>
  </section>;
}


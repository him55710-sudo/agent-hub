"use client";
import {useCallback,useEffect,useRef,useState,type FormEvent,type PointerEvent as ReactPointerEvent} from "react";
import {members,sealed} from "@/lib/kirio";
import {portrait} from "@/lib/discussion";
import {activeSteps,stageState,type ProjectRun} from "@/lib/project-plan";
import type {ScreenPointer} from "@/lib/screen-pointer";
import "./agent-screens.css";

type Role=(typeof members)[number];
type Frame={url:string;at:string;source:string;inputId?:string;fingerprint?:string};
type ScreenRead="cached"|"refresh";
type ScreenPacket = {type:"ready"} | {type:"issue";role:Role;message:string} |
  {type:"frame";role:Role;at:string;source:string;id?:string;image?:string;fingerprint:string};
const primaryRoles:Role[]=["Cue","Pickle","Vooy","Dot"];
const connectedRoles:Role[]=["Dot","Instinct","Poke"];
const inputLifetime=20_000;
async function screenStream(roles:readonly Role[],stored:Map<Role,Frame>,signal:AbortSignal,onPacket:(packet:ScreenPacket)=>void){
  const params=new URLSearchParams();
  for(const role of roles){
    params.append("role",role);
    const fingerprint=stored.get(role)?.fingerprint;
    if(fingerprint)params.append("have",role+":"+fingerprint);
  }
  const response=await fetch("/api/service-screen/stream?"+params,{cache:"no-store",signal});
  if(!response.ok||response.headers.get("Content-Type")?.split(";")[0]!=="application/x-ndjson"||!response.body)
    throw Error("실시간 화면 연결 응답이 없습니다.");
  const reader=response.body.pipeThrough(new TextDecoderStream()).getReader();
  let pending="";
  try{
    for(;;){
      const {value,done}=await reader.read();
      if(done)break;
      const lines=(pending+value).split("\n");pending=lines.pop()||"";
      if(pending.length>3_250_000)throw Error("실시간 화면 응답 한도를 넘었습니다.");
      for(const line of lines)if(line){
        const packet=JSON.parse(line) as ScreenPacket;
        if(packet.type==="ready"||roles.includes(packet.role))onPacket(packet);
      }
    }
  }finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
}
const timestamp=(at:string)=>new Date(at).toLocaleTimeString("ko-KR",{timeZone:"Asia/Seoul",hour:"2-digit",minute:"2-digit",second:"2-digit"});
async function api(path:string,body?:object,signal?:AbortSignal){
  const response=await fetch(path,{...(body?{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)}:{}),cache:"no-store",signal});
  const data=await response.json();
  if(!response.ok)throw Error(data.error||"연결을 확인해 주세요.");
  return data;
}
function pointOnImage(img:HTMLImageElement,clientX:number,clientY:number){
  const box=img.getBoundingClientRect();
  const scale=Math.min(box.width/img.naturalWidth,box.height/img.naturalHeight);
  const width=img.naturalWidth*scale,height=img.naturalHeight*scale;
  const x=(clientX-box.left-(box.width-width)/2)/width,y=(clientY-box.top-(box.height-height)/2)/height;
  if(Number.isFinite(x)&&Number.isFinite(y)&&x>=0&&x<1&&y>=0&&y<1)return{x,y};
}
function ScreenImage({role,frame,control,onInput}:{role:Role;frame:Frame;control:boolean;onInput:(pointer:ScreenPointer)=>void}){
  const image=useRef<HTMLImageElement>(null);
  const press=useRef<{x:number;y:number}|undefined>(undefined);
  useEffect(()=>{
    const img=image.current;
    if(!img||!control)return;
    function wheel(event:WheelEvent){
      const point=pointOnImage(img!,event.clientX,event.clientY);
      if(!point||!event.deltaY)return;
      event.preventDefault();
      const delta=Math.max(-720,Math.min(720,event.deltaY*(event.deltaMode===1?24:1)));
      onInput({...point,kind:"scroll",delta});
    }
    img.addEventListener("wheel",wheel,{passive:false});
    return()=>img.removeEventListener("wheel",wheel);
  },[control,onInput]);
  function pointerUp(event:ReactPointerEvent<HTMLImageElement>){
    const start=press.current;press.current=undefined;
    if(!control||!start||event.button!==0)return;
    const dy=start.y-event.clientY,dx=start.x-event.clientX;
    const point=pointOnImage(event.currentTarget,start.x,start.y);
    if(!point)return;
    if(event.pointerType!=="mouse"&&Math.abs(dy)>12){
      onInput({...point,kind:"scroll",delta:Math.max(-720,Math.min(720,dy*3))});
    }else if(Math.abs(dy)<8&&Math.abs(dx)<8){
      onInput({...point,kind:"tap"});
    }
  }
  return <img ref={image} src={frame.url} alt={role+" 실제 화면"} draggable={false} data-control={control}
    onPointerDown={event=>{
      if(!control||event.button!==0)return;
      press.current={x:event.clientX,y:event.clientY};
      event.currentTarget.setPointerCapture(event.pointerId);
    }}
    onPointerCancel={()=>{press.current=undefined;}}
    onPointerUp={pointerUp}/>;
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
    [showAll,setShowAll]=useState(false),[fit,setFit]=useState(true),[streaming,setStreaming]=useState(false);
  const [control,setControl]=useState<Role>(),[inputNotice,setInputNotice]=useState<Partial<Record<Role,string>>>({});
  const controlling=useRef<Role>(undefined);
  const root=useRef<HTMLElement>(null),stored=useRef(new Map<Role,Frame>()),
    readings=useRef(new Map<Role,Promise<void>>()),cursor=useRef(0),mounted=useRef(true),statusReading=useRef(false);
  const [cacheReady,setCacheReady]=useState(false);
  const [replyView,setReplyView]=useState<Partial<Record<Role,boolean>>>({});
  const [replyRuns,setReplyRuns]=useState<ProjectRun[]>([]),[replyStatus,setReplyStatus]=useState("");
  const replyReading=useRef(false);
  const refreshRuns=useCallback(async()=>{
    if(statusReading.current||document.hidden)return;
    statusReading.current=true;
    try{
      const data=await api("/api/projects?view=overview",undefined,AbortSignal.timeout(35000));
      if(mounted.current)setRuns(data.runs);
    }catch{}finally{statusReading.current=false;}
  },[]);
  async function showReply(role:Role){
    setReplyView(v=>({...v,[role]:!v[role]}));
    if(replyView[role]||replyReading.current)return;
    replyReading.current=true;
    setReplyStatus("회신을 불러오는 중…");
    try{
      const data=await api("/api/projects",undefined,AbortSignal.timeout(45000));
      if(mounted.current){setReplyRuns(data.runs);setReplyStatus("");}
    }catch(e){if(mounted.current)setReplyStatus((e as Error).message);}
    finally{replyReading.current=false;}
  }
  const storeFrame=useCallback((role:Role,frame:Frame)=>{
    const current=stored.current.get(role);
    if(current&&Date.parse(current.at)>Date.parse(frame.at)){
      if(current.url!==frame.url)URL.revokeObjectURL(frame.url);
      return;
    }
    if(current&&current.url!==frame.url)URL.revokeObjectURL(current.url);
    stored.current.set(role,frame);
    setFrames(v=>({...v,[role]:frame}));
  },[]);
  const readScreen=useCallback(async(role:Role,mode:ScreenRead)=>{
    const pending=readings.current.get(role);
    if(pending)return pending;
    const read=(async()=>{
      let warning="";
      try{
        const query=new URLSearchParams({role});
        if(mode==="refresh")query.set("refresh","1");
        const current=stored.current.get(role);
        if(current?.at)query.set("after",current.at);
        const response=await fetch("/api/service-screen?"+query,{cache:"no-store",signal:AbortSignal.timeout(mode==="refresh"?45000:30000)});
        if(!response.ok){
          const data=await response.json().catch(()=>null);
          // An empty cache can still be populated by the next passive refresh.
          if(mode==="cached"&&response.status===409)return;
          throw Error(warning||data?.error||"화면을 불러오지 못했습니다.");
        }
        warning ||= decodeURIComponent(response.headers.get("X-Agent-Hub-Stale")||"");
        if(response.status!==204){
          if(!response.headers.get("Content-Type")?.startsWith("image/png"))throw Error("실제 화면 이미지 응답을 확인해 주세요.");
          const blob=await response.blob();
          if(!mounted.current)return;
          const frame={
            url:URL.createObjectURL(blob),
            at:response.headers.get("X-Agent-Hub-Captured-At")||"",
            source:decodeURIComponent(response.headers.get("X-Agent-Hub-Source")||""),
            inputId:response.headers.get("X-Agent-Hub-Screen-Input")||undefined,
          };
          storeFrame(role,frame);
        }
        if(mounted.current)setIssues(v=>({...v,[role]:warning}));
      }catch(e){if(mounted.current)setIssues(v=>({...v,[role]:(e as Error).message}));}
    })();
    readings.current.set(role,read);
    try{await read;}finally{readings.current.delete(role);}
  },[storeFrame]);
  async function forwardPointer(role:Role,frame:Frame,pointer:ScreenPointer){
    if(controlling.current||readings.current.get(role))return;
    if(!frame.inputId||Date.now()-Date.parse(frame.at)>=inputLifetime){
      setInputNotice(v=>({...v,[role]:"새 화면을 확인한 뒤 다시 조작하세요."}));
      void readScreen(role,"refresh");return;
    }
    controlling.current=role;
    setInputNotice(v=>({...v,[role]:""}));
    try{
      await api("/api/service-screen",{role,action:"pointer",id:frame.inputId,pointer},AbortSignal.timeout(35000));
    }catch(error){
      if(mounted.current)setInputNotice(v=>({...v,[role]:(error as Error).message}));
    }finally{
      controlling.current=undefined;
      if(mounted.current)void readScreen(role,"refresh");
    }
  }
  useEffect(()=>{
    mounted.current=true;
    return()=>{mounted.current=false;for(const frame of stored.current.values())URL.revokeObjectURL(frame.url);stored.current.clear();};
  },[]);
  useEffect(()=>{
    let disposed=false;
    setCacheReady(false);
    async function restore(){
      await Promise.all((only?[only]:members).map(role=>readScreen(role,"cached")));
      if(!disposed)setCacheReady(true);
    }
    void restore();return()=>{disposed=true;};
  },[readScreen,only]);
  useEffect(()=>{
    if(!cacheReady)return;
    void refreshRuns();
    const timer=setInterval(()=>void refreshRuns(),15000);
    return()=>clearInterval(timer);
  },[cacheReady,refreshRuns]);
  useEffect(()=>{
    if(!cacheReady||!live){setStreaming(false);return;}
    let disposed=false,timer:ReturnType<typeof setTimeout>;
    const lifetime=new AbortController();
    let stream:AbortController|undefined;
    const active=only?[only]:selected?[selected]:showAll?members:primaryRoles;
    let browserIndex=0,androidIndex=0,running=false;
    const browser=active.filter(role=>connectedRoles.includes(role));
    const android=active.filter(role=>!connectedRoles.includes(role));
    async function next(){
      if(disposed||document.hidden||running)return;
      running=true;
      stream=new AbortController();
      let ready=false;
      try{
        await screenStream(active,stored.current,AbortSignal.any([stream.signal,lifetime.signal,AbortSignal.timeout(34000)]),packet=>{
          if(disposed||document.hidden)return;
          if(packet.type==="ready"){ready=true;setStreaming(true);return;}
          if(packet.type==="issue"){setIssues(v=>({...v,[packet.role]:packet.message}));return;}
          const prior=stored.current.get(packet.role);
          let url=prior?.fingerprint===packet.fingerprint?prior?.url:undefined;
          if(packet.image&&!url){
            if(packet.image.length>3_200_000)return;
            const bytes=Uint8Array.from(atob(packet.image),character=>character.charCodeAt(0));
            url=URL.createObjectURL(new Blob([bytes],{type:"image/png"}));
          }
          if(!url){stream?.abort();return;}
          storeFrame(packet.role,{url,at:packet.at,source:packet.source,inputId:packet.id,fingerprint:packet.fingerprint});
          setIssues(v=>({...v,[packet.role]:""}));
        });
      }catch{}
      if(!ready&&!disposed&&!document.hidden&&!controlling.current){
        setStreaming(false);
        const roles=[android[androidIndex++%android.length],browser[browserIndex++%browser.length]];
        await Promise.all(roles.filter(Boolean).map(role=>readScreen(role,"refresh")));
      }
      running=false;
      if(!disposed&&!document.hidden)timer=setTimeout(()=>void next(),ready?750:2000);
    }
    function visibility(){
      clearTimeout(timer);
      if(document.hidden){stream?.abort();setStreaming(false);}
      else void next();
    }
    document.addEventListener("visibilitychange",visibility);
    void next();
    return()=>{disposed=true;clearTimeout(timer);lifetime.abort();document.removeEventListener("visibilitychange",visibility);};
  },[cacheReady,live,only,selected,showAll,readScreen,storeFrame]);
  const [now,setNow]=useState(0);
  useEffect(()=>{
    const tick=()=>setNow(Date.now());tick();
    const timer=setInterval(tick,1000);
    return()=>clearInterval(timer);
  },[]);
  const isFresh=(role:Role)=>!!frames[role]?.inputId&&!issues[role]&&now-Date.parse(frames[role]!.at)<inputLifetime;
  async function fullscreen(){
    try{if(document.fullscreenElement)await document.exitFullscreen();else await root.current?.requestFullscreen();}catch{}
  }
  useEffect(()=>{
    function key(e:KeyboardEvent){
      if(e.metaKey||e.ctrlKey||e.altKey||(e.target as HTMLElement).closest("input,textarea,select,[contenteditable]"))return;
      if(e.key.toLowerCase()==="f"){e.preventDefault();void fullscreen();}
      if(e.key.toLowerCase()==="l"&&!only){setSelected(undefined);setShowAll(v=>!v);}
      if(e.key.toLowerCase()==="r"){const roles=showAll?members:primaryRoles;e.preventDefault();void readScreen(only||selected||roles[cursor.current++%roles.length],"refresh");}
      if(e.key==="Escape")setSelected(undefined);
    }
    window.addEventListener("keydown",key);return()=>window.removeEventListener("keydown",key);
  },[only,selected,showAll,readScreen]);
  const visible=only?[only]:selected?[selected]:showAll?members:primaryRoles;
  const freshCount=visible.filter(isFresh).length;
  return <section ref={root} className={"agent-wall"+(only?" wall-inline":"")+(selected?" wall-focused":"")} style={{"--wall-columns":showAll?"3":"2"} as React.CSSProperties} aria-label="에이전트 작업 화면">
    <header className="wall-toolbar"><a href="#command" className="wall-brand"><img src="/brand/autoss.webp" alt=""/>Kirio <span>/ AI 팀</span></a>
      <span className="wall-count">{freshCount}/{visible.length} 새 화면</span>
      <nav><button onClick={()=>setLive(v=>!v)} aria-pressed={live}>{live?(streaming?(freshCount?"실시간 수신":"새 화면 대기"):"자동 갱신"):"갱신 중지"}</button>
      <button onClick={()=>setFit(v=>!v)} aria-pressed={fit}>{fit?"전체 화면":"화면 채우기"}</button>
      {!only&&<button onClick={()=>{setSelected(undefined);setShowAll(v=>!v);}}>L · {showAll?"4분할":"전체 6개"}</button>}
      <button onClick={()=>void fullscreen()}>F · 전체화면</button><a href="#telegram">Telegram</a><a href="#command" aria-label="작업실로 돌아가기">✕</a></nav>
    </header>
    <div className="wall-grid" data-single={visible.length===1}>
      {visible.map(role=>{
        const frame=frames[role],work=runs.flatMap(run=>activeSteps(run).map(step=>({run,step}))).find(x=>x.step.role===role);
        const fresh=isFresh(role), activeControl=fresh&&control===role;
        const latest=replyView[role]?replyRuns.flatMap(run=>run.stages.filter(s=>s.role===role&&s.result&&!sealed(run,s)).map(step=>({step,at:step.finished||run.at}))).sort((a,b)=>b.at.localeCompare(a.at))[0]:undefined;
        return <article key={role} className={"wall-pane"+(work?" wall-working":"")}>
          <header><img src={portrait(role)} alt=""/><a href={"#agent/"+role}>{role}</a><span className="wall-state">{work?stageState(work.step):"대기"}</span>
            <time title={frame?.source} dateTime={frame?.at||undefined}>{frame?.at?(fresh?"새 화면 ":"저장 ")+timestamp(frame.at):"수신 대기"}</time>
            {fresh&&<button className="wall-control" title="현재 앱에 클릭과 스크롤 전달" aria-pressed={activeControl} onClick={()=>setControl(activeControl?undefined:role)}>{activeControl?"조작 중":"조작"}</button>}
            <button title={role+" 화면 갱신"} aria-label={role+" 화면 갱신"} onClick={()=>void readScreen(role,"refresh")}>↻</button>
            <button title="회신 원문" aria-label={role+" 회신 원문"} onClick={()=>void showReply(role)}>☰</button>
            {!only&&<button aria-label={role+" 화면 확대"} onClick={()=>setSelected(selected?undefined:role)}>⤢</button>}
          </header>
          <div className={"wall-viewport"+(fit||activeControl?" wall-fit":"")}>
            {replyView[role]?<div className="wall-reply"><small>최근 실제 회신</small><p>{latest?.step.result||replyStatus||"수신된 회신이 없습니다."}</p><a href={"#desk/"+role}>대화 기록 열기 ↗</a></div>:
              frame?<ScreenImage role={role} frame={frame} control={activeControl} onInput={pointer=>void forwardPointer(role,frame,pointer)}/>:<div className="wall-placeholder"><img src={portrait(role)} alt=""/><span>화면 수신 대기</span><button onClick={()=>void readScreen(role,"refresh")}>화면 확인</button></div>}
            {inputNotice[role]&&<p className="wall-input-notice" role="status">{inputNotice[role]}</p>}
            {issues[role]&&<details className="wall-warning"><summary>{frame?"최근 화면 표시 · 갱신 대기":"연결 확인 필요"}</summary><p>{issues[role]}</p><a href="#services">연결 설정 ↗</a></details>}
          </div>
          <DirectMessage role={role} onSent={()=>{void refreshRuns();}}/>
        </article>;
      })}
    </div>
  </section>;
}


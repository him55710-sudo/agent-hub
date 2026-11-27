"use client";
import {useEffect,useState,type FormEvent} from "react";
import {members} from "@/lib/kirio";
import {portrait} from "@/lib/discussion";
import type {telegramState} from "@/lib/telegram-hub";
type State=ReturnType<typeof telegramState>;
export default function TelegramConnection(){
  const [state,setState]=useState<State>(),[busy,setBusy]=useState(false),[issue,setIssue]=useState("");
  useEffect(()=>{let active=true;async function read(){try{const r=await fetch("/api/telegram-hub",{cache:"no-store"});const data=await r.json();if(r.ok&&active)setState(data);}catch{}}
    void read();const timer=setInterval(read,5000);return()=>{active=false;clearInterval(timer);};},[]);
  async function request(body:object){
    setBusy(true);setIssue("");
    try{const r=await fetch("/api/telegram-hub",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});const data=await r.json();if(!r.ok)throw Error(data.error);setState(data);return true;}
    catch(e){setIssue((e as Error).message);return false;}finally{setBusy(false);}
  }
  async function configure(e:FormEvent<HTMLFormElement>){e.preventDefault();const form=e.currentTarget;const token=String(new FormData(form).get("token")||"");if(await request({action:"configure",token}))form.reset();}
  return <section className="telegram-settings">
    <h2>Telegram에서 팀과 대화</h2>
    <p>Kirio 전용 봇을 연결하면 여섯 에이전트에게 요청하고 같은 Telegram 대화에서 답장을 받습니다.</p>
    <div className="telegram-members">{members.map(role=><span key={role}><img src={portrait(role)} alt=""/>{role}<code>/{role.toLowerCase()}</code></span>)}</div>
    {state?.owner?<div className="telegram-connected"><b>@{state.username} · 연결됨</b><p>예시 · /vooy 이번 공모전의 심사 기준을 정리해 줘</p><button disabled={busy} onClick={()=>void request({action:"toggle",enabled:!state.enabled})}>{state.enabled?"Telegram 수신 중지":"Telegram 수신 시작"}</button></div>:
      state?.pairCode&&Date.now()<(state.pairExpires||0)?<div className="telegram-connected"><a href={"https://t.me/"+state.username+"?start="+state.pairCode} target="_blank" rel="noreferrer">Telegram에서 내 계정 연결 ↗</a><p>열린 대화에서 시작을 누르면 이 계정의 요청을 받습니다. 연결 링크는 15분 동안 유효합니다.</p></div>:null}
    <form onSubmit={configure}><label htmlFor="telegram-token">Hub 전용 BotFather 토큰</label><div><input name="token" id="telegram-token" type="password" autoComplete="off" required placeholder="123456789:AA…" /><button disabled={busy}>{busy?"확인 중…":"봇 연결"}</button></div><small>토큰은 이 Windows 계정의 암호화 저장소에 보관됩니다.</small></form>
    <p><a href="https://t.me/BotFather" target="_blank" rel="noreferrer">BotFather 열기 ↗</a> · <a href="https://t.me/interaction_poke_bot" target="_blank" rel="noreferrer">기존 Poke 대화 ↗</a></p>
    {(issue||state?.issue)&&<p role="status">{issue||state?.issue}</p>}
    <p className="telegram-runtime-note">PC와 Kirio가 실행 중일 때 요청과 회신을 전달합니다.</p>
  </section>;
}


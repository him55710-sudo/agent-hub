"use client";
import {useEffect,useState} from "react";
type State={transport?:string;egoSpaceId?:number;paired:boolean;pairing:boolean;connected:boolean;paused:boolean;error?:string;dotUrl?:string;roles:Record<string,{ready:boolean;detail:string;url?:string}>;jobs:{id:string;role:string;state:string;detail?:string}[]};
export default function BrowserConnection(){
 const [state,setState]=useState<State>(),[token,setToken]=useState(""),[busy,setBusy]=useState(false),[issue,setIssue]=useState(""),[space,setSpace]=useState("");
 async function refresh(signal?:AbortSignal){const response=await fetch("/api/browser-bridge",{cache:"no-store",signal});if(!response.ok)throw Error("브라우저 연결 상태를 읽지 못했습니다.");const data=await response.json();if(!signal?.aborted)setState(data);}
 useEffect(()=>{const controller=new AbortController();const update=()=>void refresh(controller.signal).catch(()=>{});update();const timer=setInterval(update,5000);return()=>{controller.abort();clearInterval(timer);};},[]);
 async function action(action:string){setBusy(true);setIssue("");try{const response=await fetch("/api/browser-bridge",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action,...(action==="ego"?{spaceId:space?Number(space):state?.egoSpaceId}:{})})});const data=await response.json();if(!response.ok)throw Error(data.error||"연결을 확인하세요.");if(data.token)setToken(data.token);else setToken("");await refresh();}catch(error){setIssue((error as Error).message);}finally{setBusy(false);}}
 return <details className="ops-card"><summary>Dot 웹 · Instinct WhatsApp 연결 · {state?.transport==="ego"?"ego 대화 등록됨":state?.connected?"확장 연결됨":state?.paired?"브라우저 대기":"설정 필요"}</summary>
  <p>이미 로그인한 개인 Dot 웹 대화와 실제 Instinct WhatsApp에 요청을 전달하고 회신을 자동으로 읽습니다. 실제 두 서비스가 작업하며, Hub가 결과를 Notion에 기록합니다.</p>
  <p><b>ego(lite)</b>의 같은 작업공간에 개인 Dot과 Instinct 대화를 열어 두세요. 요청 직전 실제 대화·빈 입력칸·전송 원문을 다시 확인합니다. 사용자가 제어를 가져가면 멈춥니다.</p>
  <div className="ops-links"><label>ego 작업공간 번호 <input type="number" min="1" value={space||state?.egoSpaceId||""} onChange={event=>setSpace(event.target.value)} style={{width:85}}/></label><button disabled={busy||!(space||state?.egoSpaceId)} onClick={()=>void action("ego")}>{busy?"실제 대화 확인 중…":state?.transport==="ego"?"ego 대화 다시 확인":"ego 대화 연결"}</button></div>
  <details><summary>Chrome 확장으로 연결</summary><ol><li>로컬 브라우저 확장 설치 후 Hub 연결 키를 저장합니다. 확장은 ChatGPT·WhatsApp과 이 PC의 Hub에 접근합니다.</li><li>각 실제 대화 탭을 열고 확장 버튼에서 <b>현재 대화 연결</b>을 누릅니다.</li><li>프로젝트 대화에서 <b>실제 앱 / 연결된 서비스</b>와 Dot·Instinct를 선택합니다.</li></ol>
  <p>확장 폴더: <code>%LOCALAPPDATA%\Agent Hub\browser-extension</code></p>
  <div className="ops-links"><a href={state?.dotUrl||"https://chatgpt.com/"} target="_blank" rel="noreferrer">개인 Dot 웹 대화 열기 ↗</a><a href="https://web.whatsapp.com/" target="_blank" rel="noreferrer">Instinct WhatsApp 열기 ↗</a></div>
  <div className="ops-links"><button disabled={busy} onClick={()=>void action("pair")}>확장 연결 키 발급</button></div>
  {token&&<div><p>5분 안에 확장에 저장하세요. 이 키는 이 PC의 대화 연결용입니다.</p><label>확장 연결 키<input type="password" readOnly value={token}/></label><button onClick={()=>void navigator.clipboard.writeText(token).then(()=>setIssue("연결 키를 복사했습니다.")).catch(()=>setIssue("연결 키를 직접 복사하세요."))}>연결 키 복사</button></div>}
  </details><div className="ops-links">{state?.paired&&<><button disabled={busy} onClick={()=>void action(state.paused?"resume":"pause")}>{state.paused?"새 요청 전달 재개":"새 요청 전달 중지"}</button><button disabled={busy} onClick={()=>void action("disconnect")}>브라우저 연결 해제</button></>}</div>
  {state&&Object.entries(state.roles).map(([role,connection])=><p key={role}><b>{role} · {connection.ready?(state.transport==="ego"?"등록됨 · 전송 직전 재확인":"실제 대화 확인됨"):"대기"}</b><br/>{connection.detail}</p>)}
  {state?.paused&&<p>새 요청 전달을 중지했습니다. 이미 보낸 작업의 회신은 계속 보관합니다.</p>}
  {(issue||state?.error)&&<p role="status">{issue||state?.error}</p>}
  {!!state?.jobs.length&&<details><summary>최근 브라우저 전달 기록</summary>{state.jobs.slice(0,8).map(job=><p key={job.id}>{job.role} · {job.state}<br/>{job.detail||job.id}</p>)}</details>}
 </details>;
}

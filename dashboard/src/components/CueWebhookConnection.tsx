"use client";
import { useEffect, useState } from "react";
type Status = { configured: boolean; selected: boolean; paused: boolean; replyFrom?: string; verifiedAt?: string;
  verification?: { id: string; state: "queued" | "sending" | "accepted" | "uncertain" | "attention" | "reply"; detail?: string; responseStatus?: number; threadId?: string };
  capability?: { checkedAt:string; authentication:"not-exposed"; emailDelivery:"interactive-confirmation" } };
export default function CueWebhookConnection() {
  const [state,setState]=useState<Status>(),[url,setUrl]=useState(""),[headerName,setHeaderName]=useState("Authorization"),[headerValue,setHeaderValue]=useState(""),[replyFrom,setReplyFrom]=useState("lago366@bot.cue.im"),[busy,setBusy]=useState(false),[issue,setIssue]=useState("");
  const verificationPending = !!state?.verification && !["reply", "attention"].includes(state.verification.state);
  useEffect(()=>{const controller=new AbortController();void fetch("/api/cue-webhook",{cache:"no-store",signal:controller.signal}).then(async r=>{if(!r.ok)throw Error("Cue 연결 상태를 읽지 못했습니다.");setState(await r.json());}).catch(error=>{if(!controller.signal.aborted)setIssue(error.message);});return()=>controller.abort();},[]);
  useEffect(() => {
    if (!verificationPending) return;
    const controller = new AbortController();
    let loading = false;
    const timer = setInterval(async () => {
      if (loading || document.hidden) return;
      loading = true;
      try {
        const response = await fetch("/api/cue-webhook", { cache: "no-store", signal: controller.signal });
        if (response.ok && !controller.signal.aborted) setState(await response.json());
      } catch { /* The next status read can recover without sending again. */ }
      finally { loading = false; }
    }, 5000);
    return () => { clearInterval(timer); controller.abort(); };
  }, [verificationPending]);
  async function save(action:string){setBusy(true);setIssue("");try{const response=await fetch("/api/cue-webhook",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(action==="connect"?{action,url,headerName,headerValue,replyFrom}:action==="verify"?{action,id:crypto.randomUUID()}:{action})});const value=await response.json();if(!response.ok)throw Error(value.error);setState(value);if(action==="connect"){setUrl("");setHeaderValue("");}}catch(error){setIssue((error as Error).message);}finally{setBusy(false);}}
  return <section className="ops-card"><h2>실제 Cue · 웹훅 연결</h2><p>{!state?"Cue 전달 경로 확인 중…":state.selected?(state.paused?"웹훅 선택됨 · 새 전송 일시정지":"새 Cue 프로젝트 요청 → 인증 웹훅 → 실제 결과 메일 → Notion"):"새 Cue 프로젝트 요청은 기존 연결을 사용합니다."}</p><p>검증은 짧은 요청 한 건을 보내고 같은 번호의 결과 메일을 확인합니다. 실행은 Cue 사용량에 포함됩니다.</p>{state?.verifiedAt&&<p>최근 실제 왕복 확인 {new Date(state.verifiedAt).toLocaleString("ko-KR",{timeZone:"Asia/Seoul"})}</p>}
  {state?.capability&&!state.configured&&<p role="status">{new Date(state.capability.checkedAt).toLocaleDateString("ko-KR",{timeZone:"Asia/Seoul"})} 계정 점검에서는 인증 헤더 발급 메뉴를 찾지 못했고, Gmail 발송에 건별 확인이 필요했습니다. Cue 지원팀이 안내한 전용 URL과 인증 헤더가 있으면 아래에 저장하세요. <a href="#desk/Cue">실제 Cue와 대화 →</a></p>}
  {state?.configured&&<div className="ops-links"><button type="button" disabled={busy||state.paused||verificationPending} onClick={()=>void save("verify")}>검증 요청 1건 보내기</button><button type="button" disabled={busy||(!state.selected&&!state.verifiedAt)} onClick={()=>void save(state.selected?(state.paused?"resume":"pause"):"select")}>{state.selected?(state.paused?"전송 재개":"새 전송 일시정지"):"새 프로젝트에 웹훅 사용"}</button>{state.selected&&<button type="button" disabled={busy} onClick={()=>void save("android")}>기존 연결 사용</button>}<a href="#desk/Cue">Cue와 대화 →</a></div>}
  {state?.verification && <div role="status">
    <p>{state.verification.responseStatus ? `HTTP ${state.verification.responseStatus} · ` : ""}{state.verification.detail}</p>
    <p>요청 번호 <code>{state.verification.id}</code>{state.verification.threadId && <> · <a href={`https://mail.google.com/mail/u/0/#all/${encodeURIComponent(state.verification.threadId)}`} target="_blank" rel="noreferrer">결과 메일 원문 ↗</a></>}</p>
  </div>}
  <details><summary>{state?.configured?"연결 정보 교체":"전용 URL과 인증 헤더 연결"}</summary><form onSubmit={e=>{e.preventDefault();void save("connect");}} autoComplete="off"><label>Cue 웹훅 URL<input type="password" value={url} onChange={e=>setUrl(e.target.value)} required maxLength={4096} autoComplete="new-password"/></label><label>인증 헤더 이름<input value={headerName} onChange={e=>setHeaderName(e.target.value)} required maxLength={90}/></label><label>인증 헤더 값<input type="password" value={headerValue} onChange={e=>setHeaderValue(e.target.value)} required maxLength={4096} autoComplete="new-password"/></label><label>Cue에서 설정한 결과 메일 발신 계정<select value={replyFrom} onChange={e=>setReplyFrom(e.target.value)}><option value="lago366@bot.cue.im">Lago · Cue 전용 주소</option><option value="him55710@gmail.com">Cue에 연결된 오너 Gmail</option></select></label><p>주소와 인증 값은 이 Windows 사용자에게 암호화하여 보관합니다. 대화·Notion·GitHub에는 기록하지 않습니다.</p><button disabled={busy}>{busy?"저장 중…":"Cue 웹훅 연결"}</button></form></details>{issue&&<p role="alert">{issue}</p>}</section>;
}

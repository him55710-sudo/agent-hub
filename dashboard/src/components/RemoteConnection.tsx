"use client";
import { useEffect, useState } from "react";
import { signOut } from "next-auth/react";
import "./remote.css";

type State = { paired?: boolean; online?: boolean; lastSeen?: number; configured?: boolean; issue?: string; origin?: string; direct?: boolean; runtime?:"server"|"pc" };
export default function RemoteConnection({ account }: { account?: string }) {
  const [status,setStatus] = useState<State>({});
  const [code,setCode] = useState("");
  const [notice,setNotice] = useState("");
  const [busy,setBusy] = useState(false);
  const [open,setOpen] = useState(false);
  const [result,setResult] = useState<"checking"|"reachable"|"unreachable"|"signed-out">("checking");
  const [checking,setChecking] = useState(false);
  const [retry,setRetry] = useState(0);
  const endpoint = account ? "/api/hosted/connection" : "/api/remote-link";
  useEffect(() => {
    const controller = new AbortController();
    let pending=false;
    const refresh = async () => {
      if (pending || document.hidden) return;
      pending=true;setChecking(true);
      try {
        const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(20000)]);
        const response = await fetch(endpoint, { cache: "no-store", signal });
        const data = response.ok ? await response.json() : undefined;
        if (!controller.signal.aborted) {
          if(data)setStatus(data);
          setResult(data?"reachable":response.status===401?"signed-out":"unreachable");
        }
      } catch {
        if(!controller.signal.aborted)setResult("unreachable");
      } finally {
        pending=false;
        if(!controller.signal.aborted)setChecking(false);
      }
    };
    void refresh();
    const timer = setInterval(() => void refresh(),15000);
    document.addEventListener("visibilitychange",refresh);
    return () => { controller.abort(); clearInterval(timer); document.removeEventListener("visibilitychange",refresh); };
  }, [endpoint,retry]);
  async function connect() {
    setBusy(true);
    try {
      const response = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" },
        body: account ? "{}" : JSON.stringify({code:code.trim()}) });
      if (!response.ok) throw Error();
      const value = await response.json();
      if (account) { setCode(value.code); setNotice("이 코드를 5분 안에 PC의 서비스 설정 → 모바일 연결에 입력하세요. 새로 발급하면 앞선 PC 연결이 해제됩니다."); }
      else { setStatus(value); setCode(""); setNotice("PC를 연결했습니다. 공개 사이트에서 대화·작업·승인을 사용할 수 있습니다."); }
    } catch { setNotice("연결 정보를 확인하고 다시 시도해 주세요."); }
    finally { setBusy(false); }
  }
  const online=result==="reachable"&&status.online===true;
  const server=status.runtime==="server";
  const label=result==="checking"?"실행 환경 확인 중":result==="signed-out"?"다시 로그인 필요":online?
    server?"서버 실행 중":"PC 연결됨":result==="reachable"&&status.paired===false?"계정 연결 필요":server?"서버 연결 끊김":"PC에 연결할 수 없음";
  const hint=result==="checking"?"이 계정에 연결된 실행 환경을 확인 중입니다.":result==="signed-out"?"연결된 Google 계정으로 로그인해 주세요.":
    result==="reachable"&&status.paired===false?"처음 연결했던 Google 계정으로 접속하거나 연결 관리에서 상태를 확인하세요.":
    server?"실행 서버에 연결되면 진행 상황을 다시 표시합니다.":"Windows에서 autoss와 원격 연결이 실행 중인지 확인하세요. 연결이 복구되면 이 화면도 갱신됩니다.";
  return (
    <section className={"remote-connection"+(account?" remote-banner":"")} aria-label="모바일 연결">
      <div className="remote-connection-row">
        <span role={account?"status":undefined}><i className={online || (!account && status.configured && !status.issue) ? "connected" : ""}/>
          {account ? label : "모바일 연결"}</span>
        <button onClick={()=>setOpen(!open)} aria-expanded={open}>{open?"접기":account?"연결 관리":"설정"}</button>
        {account && <button onClick={()=>void signOut({callbackUrl:"/login"})}>로그아웃</button>}
      </div>
      {account && !online && <div className="remote-retry"><p>{hint}</p>{result==="signed-out"?
        <a href="/login">로그인</a> : result!=="checking"&&<button disabled={checking} onClick={()=>setRetry(value=>value+1)}>{checking?"확인 중…":"연결 다시 확인"}</button>}</div>}
      {open && <div className="remote-connection-detail">
        <p>{account || status.origin || "Google로 로그인한 공개 사이트에서 PC 연결 정보를 발급하세요."}</p>
        {status.direct ? <p>{status.runtime==="server" ? "대화·작업 지시·승인을 상시 서버에서 처리합니다. PC를 꺼도 서버에 연결된 에이전트가 작업을 이어갑니다." : "PC의 autoss와 직접 연결됩니다. PC가 켜져 있고 연결 도구가 실행 중이어야 합니다."}</p> : <>
        <label>{account?"PC 연결 코드":"공개 사이트의 PC 연결 코드"}
          <input aria-label="PC 연결 코드" type="text" value={code} readOnly={Boolean(account)} onChange={e=>setCode(e.target.value)} autoComplete="off" spellCheck={false}/>
        </label>
        <div>{account && code && <button onClick={()=>void navigator.clipboard.writeText(code).then(()=>setNotice("복사했습니다. PC의 모바일 연결 설정에 붙여넣으세요.")).catch(()=>setNotice("연결 정보를 선택해 복사해 주세요."))}>복사</button>}
          <button disabled={busy || (!account && !code.trim())} onClick={()=>void connect()}>{account?"이 PC 연결 정보 발급":"이 PC 연결"}</button>
        </div>
        <p role="status">{notice || status.issue}</p>
        </>}
      </div>}
    </section>
  );
}

'use client';
import {useEffect,useState} from 'react';
type State={available:boolean;enabled:boolean};
export default function CueDesktopConnection(){
 const [state,setState]=useState<State>(),[busy,setBusy]=useState(false),[message,setMessage]=useState('');
 useEffect(()=>{
  const controller=new AbortController();
  void fetch('/api/cue-desktop',{cache:'no-store',signal:controller.signal}).then(async response=>{
   if(!response.ok)throw Error('Cue 연결 상태를 읽지 못했습니다.');
   const value=await response.json();if(!controller.signal.aborted)setState(value);
  }).catch(()=>{if(!controller.signal.aborted)setMessage('Cue 연결 상태를 읽지 못했습니다.');});
  return()=>controller.abort();
 },[]);
 async function connect(){
  setBusy(true);setMessage('');
  try{
   const response=await fetch('/api/cue-desktop',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'connect'})});
   const value=await response.json();if(!response.ok)throw Error(value.error||'Cue 앱의 실제 대화를 확인해 주세요.');
   setState(value);setMessage('현재 Cue 대화를 저장했습니다. 선택한 팀의 프로젝트에서 사용할 수 있습니다.');
  }catch(error){setMessage((error as Error).message);}finally{setBusy(false);}
 }
 return <details className="ops-card"><summary>Cue Windows 앱 · {state?.enabled?'대화 연결 저장됨':'로그인·연결'}</summary>
  <p>이 PC의 Cue 앱에 로그인하고 사용할 에이전트 대화를 열어 두세요. 현재 대화를 연결하면 팀 프로젝트가 같은 Cue와 요청·회신을 주고받습니다.</p>
  <button type="button" disabled={busy||!state?.available} onClick={()=>void connect()}>{busy?'현재 대화 확인 중…':'현재 Cue Windows 대화 연결'}</button>
  {state&&!state.available&&<p>이 기능은 Cue 연결 도구가 설치된 Windows 실행 호스트에서 사용할 수 있습니다.</p>}
  {message&&<p role="status">{message}</p>}
 </details>;
}

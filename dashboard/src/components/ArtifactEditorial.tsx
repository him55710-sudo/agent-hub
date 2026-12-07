"use client";
import {useRef,useState} from 'react';
import type {TaskArtifact} from '@/lib/task-ledger';
import {compareEditorial,humanizerSource} from '@/lib/editorial-review';
import './artifact-editorial.css';
export default function ArtifactEditorial({artifact,participants,active,onSubmitted}:{artifact:TaskArtifact;participants:string[];active:boolean;onSubmitted:()=>void}) {
  const [agent,setAgent]=useState(participants.includes('Cue')?'Cue':participants[0]||'');
  const [candidate,setCandidate]=useState(''),[busy,setBusy]=useState(false),[notice,setNotice]=useState('');
  const pending=useRef<{agent:string;id:string}|undefined>(undefined);
  const changes=compareEditorial(artifact.text,candidate);
  async function send(){
    if(busy)return;setBusy(true);setNotice('');
    pending.current=pending.current?.agent===agent?pending.current:{agent,id:crypto.randomUUID()};
    try{
      const response=await fetch('/api/agent-messages',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({action:'editorial-review',artifactId:artifact.id,to:agent,id:pending.current.id}),signal:AbortSignal.timeout(45000)});
      const result=await response.json();if(!response.ok)throw Error(result.error||'요청을 확인하지 못했습니다.');
      setNotice('같은 프로젝트 대화에 편집을 요청했습니다. 결과도 원문과 별도로 보관됩니다.');onSubmitted();
    }catch(error){setNotice(error instanceof Error?error.message:'연결을 확인하세요.');}finally{setBusy(false);}
  }
  return <details className="artifact-editorial"><summary>제출 문안 다듬기·대조</summary>
    <p>원본을 보존하고 <a href={humanizerSource} target="_blank" rel="noreferrer">Humanizer 문체 규칙</a>으로 편집을 요청합니다.</p>
    <label>편집할 에이전트 <select aria-label="문안 편집 에이전트" value={agent} onChange={e=>setAgent(e.target.value)} disabled={busy}>{participants.map(p=><option key={p}>{p}</option>)}</select></label>
    <button disabled={busy||!active||!agent||artifact.text.length>9500} onClick={()=>void send()}>{busy?'요청 확인 중…':'이 문안의 편집 요청'}</button>
    {artifact.text.length>9500&&<p>9,500자가 넘는 문안은 구간별로 작업 요청에 넣어 주세요.</p>}
    {notice&&<p role="status">{notice}</p>}
    <label>수정 문안 대조<textarea aria-label="수정 문안 대조" rows={5} maxLength={20000} value={candidate} onChange={e=>setCandidate(e.target.value)} placeholder="수정 문안을 넣으면 수치·인용·링크의 변화를 확인합니다."/></label>
    {candidate&&<div role="status"><p>{changes.removed.length||changes.added.length?'바뀐 근거를 확인하세요.':'수치·인용·링크의 변화가 감지되지 않았습니다.'} 사실과 의미, 공모전 규정은 직접 검토해야 합니다.</p>
      {!!changes.removed.length&&<p>원문에서 빠짐: {changes.removed.join(' · ')}</p>}{!!changes.added.length&&<p>새로 들어감: {changes.added.join(' · ')}</p>}</div>}
  </details>;
}

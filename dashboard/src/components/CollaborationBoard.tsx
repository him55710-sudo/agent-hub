import type {BusMessage,BusSession} from '@/lib/agent-message-bus';
import {collaborationStateNames,collaborationTasks} from '@/lib/collaboration-view';
import {portrait} from '@/lib/discussion';

export default function CollaborationBoard({session,messages}:{session:BusSession;messages:BusMessage[]}){
  const tasks=collaborationTasks(session,messages),roots=tasks.filter(t=>t.from==='owner'),latest=roots.at(-1);
  const delegated=tasks.filter(t=>t.from!=='owner'),done=tasks.filter(t=>t.work==='done').length;
  return <section className="collab-board" aria-label="팀 분담과 작업 현황">
    <header className="collab-heading"><div><span className="collab-eyebrow">{session.coordination?.mode==='discussion'?'팀 토론':'팀 작업실'}</span>
      <h3>{latest?.work==='done'?'팀의 결과가 도착했어요':'누가 무엇을 맡고 있나요?'}</h3></div>
      <span className="collab-count">{done} / {tasks.length} 작업 완료</span></header>
    <div className="collab-team" aria-label="참여 에이전트">{session.participants.map(role=>{
      const own=tasks.filter(t=>t.to===role),pending=own.filter(t=>t.work!=='done');
      return <div key={role}><img src={portrait(role)} alt=""/><strong>{role}</strong>
        <small>{role===session.coordination?.coordinator?'조율 · 최종 취합':pending.length?`${pending.length}개 작업 대기`:own.length?'담당 작업 완료':'아직 배정된 작업 없음'}</small></div>;
    })}</div>
    {latest&&<div className="collab-lead"><img src={portrait(latest.to)} alt=""/><div><strong>{latest.to} <span>→ 분담 · 취합</span></strong><p>{latest.body}</p></div>
      <span className={'collab-status is-'+latest.state}>{collaborationStateNames[latest.state]}</span></div>}
    {delegated.length?<ol className="collab-tasks" aria-label="실제로 배정된 동료 작업">{delegated.map(task=><li key={task.id}>
      <div className="collab-task-person"><img src={portrait(task.to)} alt=""/><div><strong>{task.to}</strong><small>{task.from}에게 받은 작업</small></div>
        <span className={'collab-status is-'+task.state}>{collaborationStateNames[task.state]}</span></div>
      <p>{task.body}</p>
      {task.problem&&<p className="collab-problem">{task.problem.issue}</p>}
      <a href={'#collab-message-'+task.id} onClick={event=>{event.preventDefault();const el=document.getElementById('collab-message-'+task.id);const history=el?.closest('details');if(history)history.open=true;el?.scrollIntoView({behavior:'smooth',block:'center'});}}>원문과 처리 기록 보기 ↗</a>
    </li>)}</ol>:<p className="collab-empty">{latest&&['timed-out','cancelled'].includes(latest.state)?'이 작업의 배정이 중단됐습니다. 아래 원문에서 이유를 확인하고 새 요청으로 이어가세요.':session.coordination?'Cue가 실제 업무를 배정하면 담당별 작업이 이곳에 나타납니다.':'에이전트가 동료에게 맡긴 작업이 이곳에 나타납니다.'}</p>}
    {roots.filter(task=>task.answer).map(task=><article key={task.id} className="collab-final"><span className="collab-eyebrow">{task.work==='blocked'?'진행 결과 · 확인 필요':'최종 결과'} · {task.to}</span>
      <p>{task.answer}</p><small>실제 에이전트 회신 · 원문과 승인 기록은 아래에 보관됩니다.</small></article>)}
    <p className="collab-note">상태는 실제 전달·회신 기록 기준입니다. 앱 내부에서 수행 중인 행동은 관측되지 않을 수 있습니다.</p>
  </section>;
}

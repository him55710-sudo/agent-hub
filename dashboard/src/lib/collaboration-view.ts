import type {BusMessage,BusSession} from './agent-message-bus';

export function collaborationTasks(session:BusSession,messages:BusMessage[]){
  const scoped=messages.filter(m=>m.sessionId===session.id&&m.projectId===session.projectId);
  return scoped.filter(m=>m.taskId===m.id&&!m.control).map(task=>{
    const turns=scoped.filter(m=>m.taskId===task.id);
    const question=turns.find(m=>m.ownerQuestion?.status==='open');
    const problem=turns.findLast(m=>m.issue&&m.work!=='done'&&m.ownerQuestion?.status!=='answered');
    const state=task.stopped?task.stopped.kind==='timeout'?'timed-out':'cancelled':!session.active&&task.work!=='done'?'paused':question?'approval':task.work==='done'?'done':
      task.work==='blocked'?'blocked':task.work==='waiting'?'waiting':problem?'attention':
      task.delivery==='delivered'?'reply':task.delivery==='received'?'reply':'queued';
    return {...task,state,question,problem};
  });
}
export const collaborationStateNames:Record<string,string>={'timed-out':'기한 초과',cancelled:'종료됨',paused:'일시정지',approval:'내 승인 대기',done:'완료',blocked:'작업 보류',waiting:'동료 결과 대기',attention:'연결 확인 필요',reply:'답변 대기',queued:'전달 대기'};

import {createBusSession,enqueueOwnerMessage,readBus,replyPacket} from './agent-message-bus';
import {cueDesktopEnabled} from './cue-desktop';
import {quotaNotice} from './discussion';
import {activeSteps,makeHandoff,type ProjectRun,type Step} from './project-plan';

export function usesCueDesktopProjectStep(dir:string,run:ProjectRun,step:Step){
  if(run.mode!=='connected'||run.council||step.role!=='Cue')return false;
  if(step.transport==='native-desktop')return true;
  // An existing Android draft or delivery stays with its original bridge.
  return cueDesktopEnabled(dir)&&!step.transport&&!step.started&&!step.threadId&&
    !step.androidJobId&&!step.androidContextIds?.length&&!step.cueWebhookJobId;
}

export function cueDesktopProjectStep(dir:string,run:ProjectRun,index:number):Partial<Step>{
  const step=run.stages[index];
  if(!usesCueDesktopProjectStep(dir,run,step))throw Error('Cue Windows 프로젝트 연결을 확인하세요.');
  const sessionId=step.busSessionId||step.id,requestId=step.busRequestId||step.id;
  const state=readBus(dir);
  let root=state.messages.find(message=>message.id===requestId);
  if(!root){
    if(!activeSteps(run).some(active=>active.id===step.id))throw Error('현재 프로젝트의 Cue 작업이 보류되었습니다.');
    const turn=run.turns?.find(turn=>turn.id===step.turnId);
    const participants=turn?.roles||[...new Set(run.stages.map(stage=>stage.role))];
    createBusSession(dir,{id:sessionId,projectId:run.project,title:run.title.slice(0,120),participants,
      projectStep:{runId:run.id,stepId:step.id,transport:'native-desktop'}});
    root=enqueueOwnerMessage(dir,sessionId,'Cue',makeHandoff(run,index,8000),requestId);
  }
  const session=readBus(dir).sessions.find(session=>session.id===root.sessionId);
  if(root.sessionId!==sessionId||root.projectId!==run.project||root.to!=='Cue'||
     session?.projectStep?.runId!==run.id||session.projectStep.stepId!==step.id)
    throw Error('Cue 실제 대화의 프로젝트·업무 번호가 다릅니다.');
  const link={transport:'native-desktop' as const,busSessionId:sessionId,busRequestId:requestId,started:root.at};
  const proof=readBus(dir).messages.findLast(message=>message.sessionId===sessionId&&message.taskId===root!.id&&
    message.receipt?.transport==='native-desktop'&&replyPacket(message.receipt.raw,message.id,'Cue')===root!.answer)?.receipt;
  if(root.work==='done'&&root.answer&&proof){
    if(quotaNotice(root.answer))return {...link,status:'attention',quota:true,nativeReply:proof.raw,busReceipt:proof,
      detail:'실제 Cue 회신에서 사용량 제한을 확인했습니다.',nextCheck:Date.now()+5000};
    return {...link,status:'done',quota:false,result:root.answer,nativeReply:proof.raw,busReceipt:proof,
      finished:proof.at,detail:'Cue Windows의 실제 프로젝트 회신 확인'};
  }
  if(root.work==='blocked')return {...link,status:'attention',nextCheck:Date.now()+5000,detail:root.issue||root.ownerQuestion?.text||'Cue 실제 대화에서 확인이 필요합니다.'};
  return {...link,status:'waiting',nextCheck:Date.now()+1000,
    detail:root.issue||(root.work==='waiting'?'Cue가 실제 동료의 답변을 기다립니다.':'Cue Windows 요청·회신 확인 중')};
}

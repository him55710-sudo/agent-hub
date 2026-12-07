import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {cueDesktopProjectStep,usesCueDesktopProjectStep} from '../src/lib/project-cue-desktop';
import {activeSteps,type ProjectRun} from '../src/lib/project-plan';
import {collaborationPlan} from '../src/lib/discussion';
import {busMaySend,busWireMessage,claimBusMessage,readBus,receiveBusReceipt,type BusMessage,type BusReceipt} from '../src/lib/agent-message-bus';
import {writeTeamJson} from '../src/lib/team-feed';
import {AgentRegistry} from '../src/lib/agent-registry';
import {createMessagePump} from '../src/lib/agent-message-runtime';
import {serviceSetup} from '../src/lib/service-setup';
import {agentTransports} from '../src/lib/agent-transports';
import {createRun,addTurn,readRuns} from '../src/lib/project-engine';

const desktopTest=process.platform==='win32'?test:test.skip;

function fixture(){
  const dir=mkdtempSync(join(tmpdir(),'hub-project-cue-desktop-')),id=randomUUID();
  const run:ProjectRun={id,project:'hub',title:'Synthetic native project',brief:'기획과 제작을 협업하세요.',context:'',
    at:new Date().toISOString(),mode:'connected',collaboration:true,paused:false,
    turns:[{id,at:new Date().toISOString(),brief:'기획과 제작을 협업하세요.',roles:['Cue','Dot']}],
    stages:collaborationPlan(['Cue','Dot']).map(step=>({...step,id:randomUUID(),turnId:id,status:'pending'}))};
  const save=()=>writeTeamJson(dir,'projects.json',[run]);
  writeTeamJson(dir,'cue-desktop.json',{enabled:true,target:'fixture://cue'});save();
  return {dir,run,save,clean:()=>rmSync(dir,{recursive:true,force:true})};
}
function receipt(message:BusMessage,body:string):BusReceipt{
  return {agent:message.to,requestId:message.id,providerMessageId:'fixture:'+randomUUID(),target:'fixture://'+message.to,
    transport:message.to==='Cue'?'native-desktop':'browser',at:new Date().toISOString(),
    raw:`AH-DONE ${message.id} ${message.to}\nrequest_id: ${message.id}\n${body}\nAH-END`};
}
function answer(dir:string,message:BusMessage,body:string){
  assert.ok(claimBusMessage(dir,message.id));receiveBusReceipt(dir,message.id,receipt(message,body));
}

desktopTest('a project Cue task uses one native request and returns a verified peer-assisted final answer',()=>{
  const {dir,run,save,clean}=fixture();
  try{
    assert.equal(usesCueDesktopProjectStep(dir,run,run.stages[0]),process.platform==='win32');
    Object.assign(run.stages[0],cueDesktopProjectStep(dir,run,0));save();
    cueDesktopProjectStep(dir,run,0);
    let state=readBus(dir);assert.equal(state.messages.length,1);
    const root=state.messages[0],session=state.sessions[0];
    assert.deepEqual(session.participants,['Cue','Dot']);
    assert.deepEqual(session.projectStep,{runId:run.id,stepId:run.stages[0].id,transport:'native-desktop'});
    assert.match(root.body,/사용자 요청/);
    answer(dir,root,'[TO: Dot]\n실제 기획 초안의 위험을 검토하세요.\n[END]');
    assert.equal(cueDesktopProjectStep(dir,run,0).status,'waiting');
    const peer=readBus(dir).messages.at(-1)!;assert.equal(peer.to,'Dot');
    answer(dir,peer,'FIXTURE peer found a missing acceptance condition.');
    const back=readBus(dir).messages.at(-1)!;assert.equal(back.to,'Cue');
    answer(dir,back,'FIXTURE final plan includes that acceptance condition.');
    const result=cueDesktopProjectStep(dir,run,0);
    assert.equal(result.status,'done');assert.equal(result.result,'FIXTURE final plan includes that acceptance condition.');
    assert.equal(result.busReceipt?.requestId,back.id);assert.notEqual(back.id,root.id);
    assert.match(result.nativeReply!,new RegExp(back.id));
    Object.assign(run.stages[0],result);save();
    assert.deepEqual(activeSteps(run).map(step=>step.role),['Cue','Dot']);
    assert.equal(busMaySend(dir,'bus:'+session.id,root.id),false);
  }finally{clean();}
});

desktopTest('a project pause or suspension stops queued peer sends and resumes the same IDs',()=>{
  const {dir,run,save,clean}=fixture();
  try{
    Object.assign(run.stages[0],cueDesktopProjectStep(dir,run,0));save();
    answer(dir,readBus(dir).messages[0],'[TO: Dot]\n독립 검증을 부탁합니다.\n[END]');
    const peer=readBus(dir).messages.at(-1)!,session=readBus(dir).sessions[0];
    const allowed=()=>busMaySend(dir,'bus:'+session.id,peer.id,{role:'Dot',body:busWireMessage(peer,session)});
    assert.equal(allowed(),true);
    run.paused=true;save();assert.equal(allowed(),false);assert.equal(claimBusMessage(dir,peer.id),undefined);
    run.paused=false;run.suspension={by:randomUUID(),at:new Date().toISOString(),checkpointId:'test'};save();
    assert.equal(allowed(),false);assert.equal(claimBusMessage(dir,peer.id),undefined);
    delete run.suspension;save();assert.equal(allowed(),true);assert.equal(claimBusMessage(dir,peer.id)?.id,peer.id);
  }finally{clean();}
});

desktopTest('an existing Android delivery or webhook is never rerouted to native Cue',()=>{
  const {dir,run,clean}=fixture();try{
    for(const patch of [{transport:'android' as const},{androidJobId:randomUUID()},{androidContextIds:[randomUUID()]},
      {cueWebhookJobId:randomUUID()},{threadId:'email-thread'},{started:new Date().toISOString()}])
      assert.equal(usesCueDesktopProjectStep(dir,run,{...run.stages[0],...patch}),false);
  }finally{clean();}
});

desktopTest('a changed Cue transport is blocked before any adapter submission',async()=>{
  const {dir,run,save,clean}=fixture();try{
    Object.assign(run.stages[0],cueDesktopProjectStep(dir,run,0));save();
    const registry=new AgentRegistry().register({id:'Cue',transport:'android',
      healthCheck:async()=>({state:'ready'}),getCapabilities:()=>({messages:true,files:false,usage:false}),
      getUsage:async()=>({limited:false,remaining:null}),submit:async()=>assert.fail('Must not send to another transport'),observe:async()=>({})});
    await createMessagePump(dir,registry).tick();
    const root=readBus(dir).messages[0];assert.equal(root.delivery,'attention');assert.equal(root.attemptAt,undefined);
    assert.match(root.issue!,/다른 앱으로 자동 전송하지 않습니다/);
  }finally{clean();}
});

desktopTest('Cue connection status uses the enabled Windows route and keeps new long review requests within its wire limit',()=>{
  const {dir,run,save,clean}=fixture();try{
    const configured=serviceSetup(dir).find(row=>row.role==='Cue')!;
    if(process.platform==='win32')assert.deepEqual([configured.route,configured.state],['native-desktop','saved']);
    run.brief='b'.repeat(2000);run.turns![0].brief=run.brief;
    const review=run.stages.findIndex(step=>step.phase==='review'&&step.role==='Cue');
    for(const step of run.stages.slice(0,review)){step.status='done';step.result='long result '.repeat(3000);}
    save();Object.assign(run.stages[review],cueDesktopProjectStep(dir,run,review));save();
    const state=readBus(dir),root=state.messages[0];
    assert.ok(busWireMessage(root,state.sessions[0]).length<=12000);
    assert.match(root.body,/발췌 · 전체 원문은 Hub 기록에 보존/);
  }finally{clean();}
});

desktopTest('the actual project creation and follow-up paths pin native Cue and retain only the selected agents',()=>{
  const {dir,clean}=fixture(),old=process.env.AGENT_HUB_OFFLINE_PREVIEW;
  process.env.AGENT_HUB_OFFLINE_PREVIEW='1';
  try{
    writeTeamJson(dir,'projects.json',[]);
    const run=createRun(dir,randomUUID(),'hub','기획과 초안을 만들어 주세요.','connected',['Cue','Dot'],undefined,'project',undefined,false,true);
    assert.ok(run.stages.filter(step=>step.role==='Cue').every(step=>step.transport==='native-desktop'));
    assert.equal(usesCueDesktopProjectStep(dir,run,run.stages[0]),true);
    const pending=cueDesktopProjectStep(dir,run,0);assert.equal(pending.transport,'native-desktop');
    const turnId=randomUUID();addTurn(dir,run.id,turnId,'이전 초안을 수정해 주세요.',['Cue','Dot']);
    const follow=readRuns(dir).find(value=>value.id===run.id)!.stages.filter(step=>step.turnId===turnId);
    assert.ok(follow.length>0);assert.ok(follow.filter(step=>step.role==='Cue').every(step=>step.transport==='native-desktop'));
    assert.ok(follow.every(step=>['Cue','Dot'].includes(step.role)));
  }finally{if(old===undefined)delete process.env.AGENT_HUB_OFFLINE_PREVIEW;else process.env.AGENT_HUB_OFFLINE_PREVIEW=old;clean();}
});

desktopTest('a verified and explicitly selected webhook is used for new Cue stages only', () => {
  const root = mkdtempSync(join(tmpdir(), 'hub-project-cue-webhook-'));
  const dir = join(root, 'data'), old = process.env.AGENT_HUB_OFFLINE_PREVIEW;
  process.env.AGENT_HUB_OFFLINE_PREVIEW = '1';
  try {
    writeTeamJson(dir, 'cue-desktop.json', { enabled: true, target: 'fixture://cue' });
    writeTeamJson(join(root, 'connections'), 'cue-webhook.json', { id: 'verified-test', protectedConfig: 'fixture', useWebhook: true, paused: false });
    const run = createRun(dir, randomUUID(), 'hub', '첫 회차', 'connected', ['Cue', 'Dot'], undefined, 'project', undefined, false, true);
    assert.equal(run.stages.find(step => step.role === 'Cue')?.transport, 'native-desktop');
    assert.equal(agentTransports(dir).Cue.transport, 'native-desktop');
    writeTeamJson(dir, 'cue-desktop.json', { enabled: false });
    const standalone = createRun(dir, randomUUID(), 'hub', '데스크톱 연결 해제', 'connected', ['Cue', 'Dot'], undefined, 'project', undefined, false, true);
    assert.equal(standalone.stages.find(step => step.role === 'Cue')?.transport, 'android');
    writeTeamJson(dir, 'cue-desktop.json', { enabled: true, target: 'fixture://cue' });
    writeTeamJson(dir, 'cue-webhook-jobs.json', [{ connectionId: 'verified-test', verification: true, state: 'reply', reply: { at: new Date().toISOString() } }]);
    assert.deepEqual(agentTransports(dir).Cue, { transport: 'cue-webhook', state: 'ready' });
    assert.equal(serviceSetup(dir).find(row => row.role === 'Cue')?.route, 'cue-webhook');
    const turn = randomUUID();
    addTurn(dir, run.id, turn, '새 회차', ['Cue', 'Dot']);
    const reloaded = readRuns(dir).find(value => value.id === run.id)!;
    assert.equal(reloaded.stages.find(step => step.role === 'Cue' && step.turnId !== turn)?.transport, 'native-desktop');
    assert.equal(reloaded.stages.find(step => step.role === 'Cue' && step.turnId === turn)?.transport, 'cue-webhook');
  } finally {
    if (old === undefined) delete process.env.AGENT_HUB_OFFLINE_PREVIEW;
    else process.env.AGENT_HUB_OFFLINE_PREVIEW = old;
    rmSync(root, { recursive: true, force: true });
  }
});

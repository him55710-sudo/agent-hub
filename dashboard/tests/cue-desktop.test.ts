import {test} from 'node:test';import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync} from 'node:fs';import {join} from 'node:path';import {tmpdir} from 'node:os';import {randomUUID} from 'node:crypto';
import {cueDesktopStep,connectCueDesktop,cueDesktopBinding} from '../src/lib/cue-desktop';
import {createBusSession,enqueueOwnerMessage,claimBusMessage,setBusActive,receiveBusReceipt,readBus} from '../src/lib/agent-message-bus';
import {writeTeamJson} from '../src/lib/team-feed';
function fixture(){const dir=mkdtempSync(join(tmpdir(),'cue-desktop-'));const session=createBusSession(dir,{id:randomUUID(),projectId:'native-test',title:'test',participants:['Cue']});
 const root=enqueueOwnerMessage(dir,session.id,'Cue','승인 후 결과',randomUUID());claimBusMessage(dir,root.id);
 writeTeamJson(dir,'cue-desktop.json',{enabled:true,target:'cue://desktop/app/agents/fixture1'});
 return {dir,session,root,clean:()=>rmSync(dir,{recursive:true,force:true})};}
const snapshot=(draft='',outgoing=false,raw?:string)=>({ready:true,target:'cue://desktop/app/agents/fixture1',draft,prepared:!!draft,outgoing,rows:raw?[{name:raw,text:raw}]:[]});
test('native Cue persists send intent, reconciles a lost acknowledgement without resending, and records the real approval',async()=>{
 const {dir,session,root,clean}=fixture();let sends=0;
 try{
  await assert.rejects(cueDesktopStep(dir,root,session,true,async(_target,action,_id,body)=>{
   if(action==='send'){sends++;const state=JSON.parse(readFileSync(join(dir,'cue-desktop-jobs.json'),'utf8'));assert.equal(state[0].state,'sending');throw Error('lost acknowledgement');}
   return snapshot(action==='prepare'?body:'');
  }),/lost acknowledgement/);
  const raw=`AH-DONE ${root.id} Cue\nrequest_id: ${root.id}\nAUTOSS-ASK | ${root.id}-1 | native-test | 테스트 승인?\nAH-END`;
  const result=await cueDesktopStep(dir,root,session,false,async(_target,action)=>{assert.equal(action,'inspect');return snapshot('',true,raw);});
  assert.equal(sends,1);assert.equal(result.receipt?.raw,raw);assert.equal(result.receipt?.transport,'native-desktop');
  receiveBusReceipt(dir,root.id,result.receipt!);assert.equal(readBus(dir).messages[0].ownerQuestion?.status,'open');
 }finally{clean();}
});
test('native Cue never overwrites another draft or sends after pause, and rejects a changed binding',async()=>{
 const {dir,session,root,clean}=fixture();let actions:string[]=[];
 try{
  await assert.rejects(cueDesktopStep(dir,root,session,true,async(_target,action)=>{actions.push(action);return snapshot('human draft');}),/초안/);
  assert.deepEqual(actions,['inspect']);setBusActive(dir,session.id,false);actions=[];
  await cueDesktopStep(dir,root,session,false,async(_target,action)=>{actions.push(action);return snapshot();});assert.deepEqual(actions,['inspect']);
  writeTeamJson(dir,'cue-desktop.json',{enabled:true,target:'cue://desktop/app/agents/different'});
  await assert.rejects(cueDesktopStep(dir,root,session,false,async()=>snapshot()),/프로젝트/);
 }finally{clean();}
});
test('native Cue resumes preparation only before a send intent and completes an actual response once',async()=>{
 const {dir,session,root,clean}=fixture();let sent=false;
 try{
  await assert.rejects(cueDesktopStep(dir,root,session,true,async()=>{throw Error('read failed');}),/read failed/);
  const raw=`AH-DONE ${root.id} Cue\nrequest_id: ${root.id}\n실제 결과\nAH-END`;
  const result=await cueDesktopStep(dir,root,session,false,async(_target,action,_id,body)=>{
   if(action==='send'){sent=true;return snapshot('',true,raw);}return snapshot(action==='prepare'?body:'');});
  assert.equal(sent,true);assert.equal(result.receipt?.raw,raw);
  const cached=await cueDesktopStep(dir,root,session,false,async()=>{throw Error('must not send');});assert.deepEqual(cached,result);
 }finally{clean();}
});
test('a legacy encoding repair journals the exact owned draft before replacing it',async()=>{
 const {dir,session,root,clean}=fixture();try{
  let prepared=false;
  await cueDesktopStep(dir,root,session,true,async(_target,action,_id,body)=>{
   if(action==='inspect')return {...snapshot('legacy encoded own request'),recoverableEncoding:true};
   if(action==='prepare'){const record=JSON.parse(readFileSync(join(dir,'cue-desktop-jobs.json'),'utf8'))[0];
    assert.equal(record.recoveredDraft.raw,'legacy encoded own request');assert.equal(record.recoveredDraft.hash.length,64);prepared=true;return snapshot(body);}
   return snapshot('',true);
  });assert.equal(prepared,true);
 }finally{clean();}
});

test('Cue connection discovers only a valid current agent conversation and preserves an unfinished older binding',async()=>{
 if(process.platform!=='win32')return;
 const {dir,session,root,clean}=fixture();try{
  const target='cue://desktop/app/agents/fixture1';
  await assert.rejects(connectCueDesktop(dir,async()=>({ready:true,target:'https://different.test/'})),/실제 에이전트 대화/);
  assert.equal(cueDesktopBinding(dir)?.target,target);
  await assert.rejects(cueDesktopStep(dir,root,session,true,async()=>{throw Error('Fixture read interrupted');}));
  await assert.rejects(connectCueDesktop(dir,async()=>({ready:true,target:'cue://desktop/app/agents/different2'})),/기존 Cue 대화/);
  assert.equal(cueDesktopBinding(dir)?.target,target);
  const result=await connectCueDesktop(dir,async()=>({ready:true,target}));
  assert.equal(result.enabled,true);
  await assert.rejects(connectCueDesktop(dir,async()=>{throw Error('Fixture closed window');}),/Cue 앱을 하나 열고 로그인/);
 }finally{clean();}
});

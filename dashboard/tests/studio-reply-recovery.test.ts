import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve,relative,isAbsolute,sep} from 'node:path';
import {pathToFileURL} from 'node:url';
import test from 'node:test';
import {StudioStore} from '../src/lib/studio-store';

test('saved replies recover while unhealthy or paused, preserving ownership, active leases and immutable results',()=>{
 const store=new StudioStore(':memory:'),now=Date.now();
 try{
  const cue=store.pair('first','Cue').token,instinct=store.pair('first','Instinct').token,other=store.pair('second','Cue').token;
  store.claim(cue,now);store.claim(instinct,now);
  const run=store.start('first',{id:randomUUID(),title:'Synthetic recovery',goal:'Fixture goal',members:[{agent:'Cue',role:'Draft'},{agent:'Instinct',role:'Review'}]},now);
  const job=store.claim(cue,now).job!;
  store.pause('first',run.id,true,now);
  store.claim(cue,now,'hub','unavailable');
  assert.deepEqual(store.pendingReplies(other),[]);
  assert.equal(store.pendingReplies(cue)[0].id,job.id);
  const input={id:job.id,result:{text:'Synthetic saved reply',receiptId:randomUUID(),receivedAt:new Date(now+1000).toISOString()}};
  assert.throws(()=>store.reconcileReply(other,input,now+61000),{status:404});
  assert.throws(()=>store.reconcileReply(instinct,input,now+61000),{status:404});
  assert.throws(()=>store.reconcileReply(cue,input,now+2000),{status:409});
  assert.equal(store.reconcileReply(cue,input,now+61000).state,'done');
  assert.equal(store.reconcileReply(cue,input,now+62000).state,'done');
  assert.throws(()=>store.reconcileReply(cue,{...input,result:{...input.result,text:'Changed'}},now+62000),{status:409});
  const state=store.snapshot('first',run.id);
  assert.equal(state.runs[0].state,'paused');assert.equal(state.runs[0].jobs.length,2);
  assert.equal(state.runs[0].jobs.find(j=>j.id===job.id)?.result?.text,input.result.text);
  assert.equal(state.connections.find(c=>c.agent==='Cue')?.health,'unavailable');
  assert.deepEqual(store.pendingReplies(cue),[]);
  const queued=state.runs[0].jobs.find(j=>j.agent==='Instinct')!;
  const before=store.exportWorkspace('first');
  assert.throws(()=>store.reconcileReply(instinct,{id:queued.id}),{status:400});
  assert.throws(()=>store.reconcileReply(instinct,{id:queued.id,result:{...input.result,receivedAt:'invalid'}},now+61000),{status:400});
  assert.deepEqual(store.exportWorkspace('first'),before,'A rejected result must not consume a lease.');
 }finally{store.close();}
});

test('the shipped runner recovers a bound actual-format receipt while health is unavailable without any local write',()=>{
 const directory=mkdtempSync(join(tmpdir(),'autoss-reply-recovery-'));
 try{
  const file=join(directory,'fixture.mjs'),output=join(directory,'result.json');
  const f={id:randomUUID(),eventId:randomUUID(),output};
  writeFileSync(file,`import{writeFileSync}from'node:fs';const f=${JSON.stringify(f)};let done=false;
const json=(value,status=200)=>new Response(JSON.stringify(value),{status,headers:{'content-type':'application/json'}});
globalThis.fetch=async(input,options={})=>{const url=new URL(input),body=options.body?JSON.parse(options.body):{};
 if(url.pathname==='/api/studio/runner'){
  if(body.action==='connection')return json({agent:'Poke',name:'Poke',driver:'hub'});
  if(body.action==='claim'){if(body.health!=='unavailable')throw Error('Do not fake provider health');return done?json({},401):json({agent:'Poke',job:null});}
  if(body.action==='pending-replies')return json({jobs:[{id:f.id}]});
  if(body.action==='reconcile-reply'){if(body.id!==f.id||body.result.receiptId!==f.eventId||body.blocked!==false)throw Error('Unbound reply');writeFileSync(f.output,JSON.stringify(body));done=true;return json({state:'done'});}
 }
 if(options.method==='POST')throw Error('No local write or send permission is permitted');
 if(url.pathname==='/api/studio-bridge')return json({available:false});
 if(url.pathname==='/api/agent-messages'&&url.searchParams.get('session')===f.id&&url.searchParams.get('view')==='receipt'){
  const structured={kind:'final',text:'Synthetic saved Poke reply',eventId:f.eventId,providerUser:'fixture-user'};
  return json({sessions:[{id:f.id,active:false}],messages:[{id:f.id,delivery:'received',work:'done',receipt:{agent:'Poke',requestId:f.id,providerMessageId:f.eventId,at:new Date().toISOString(),transport:'api-mcp',raw:JSON.stringify(structured),structured}}]});
 }
 if(url.pathname==='/api/agent-messages')return json({agents:[{id:'Poke',health:{state:'unavailable'}}]});
 throw Error('Unexpected fixture request');
};`);
  const child=spawnSync(process.execPath,['--import',pathToFileURL(file).href,resolve('../scripts/studio-runner.mjs')],{encoding:'utf8',timeout:30000,env:{...process.env,AUTOSS_STUDIO_URL:'https://studio-fixture.example.test',AUTOSS_STUDIO_RUNNER_TOKEN:'ast_'+'A'.repeat(43),AUTOSS_STUDIO_RUNNER_DRIVER:'hub'}});
  assert.equal(child.error,undefined);assert.equal(child.status,78);
  const result=JSON.parse(readFileSync(output,'utf8'));assert.equal(result.result.receiptId,f.eventId);assert.equal(result.id,f.id);
 }finally{const owned=relative(tmpdir(),directory);assert.ok(!isAbsolute(owned)&&owned!=='..'&&!owned.startsWith('..'+sep));rmSync(directory,{recursive:true,force:true});}
});

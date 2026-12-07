import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync,rmSync,writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { pokeBridgeHeaders,validPokeBridge } from '../src/lib/poke-bus-http';
import { gatewaySignature } from '../src/lib/gateway-auth';
import { createBusSession,enqueueOwnerMessage,claimBusMessage,readBus,busWireMessage,stopBusTask } from '../src/lib/agent-message-bus';
import {authorizePokeBus} from '../src/lib/poke-bus-authorization';
import { syncPokeBusRecord } from '../src/lib/poke-bus-receipts';
import type { CloudJob } from '../src/lib/cloud-poke-protocol';
import {withPokeBus} from '../src/lib/poke-bus-adapter';
import {AgentRegistry,type AgentAdapter} from '../src/lib/agent-registry';

test('a slow MCP health request cannot block saved conversation status, and concurrent checks share one request',{timeout:2000},async()=>{
 const dir=mkdtempSync(join(tmpdir(),'autoss-poke-health-'));try{
  let finish!:(status:{ready:boolean;connected:boolean})=>void,calls=0;
  const waiting=new Promise<{ready:boolean;connected:boolean}>(resolve=>{finish=resolve;});
  const legacy:AgentAdapter={id:'Poke',transport:'api-telegram',healthCheck:async()=>({state:'ready'}),getCapabilities:()=>({messages:true,files:false,usage:false}),getUsage:async()=>({limited:false,remaining:null}),submit:async()=>({}),observe:async()=>({})};
  const adapter=withPokeBus(dir,legacy,async()=>{calls++;return waiting;});
  assert.equal(adapter.transport,'api-telegram');
  writeFileSync(join(dir,'remote-gateway.json'),JSON.stringify({origin:'https://example.test',key:'a'.repeat(64)}));
  writeFileSync(join(dir,'poke-bus-connection.json'),JSON.stringify({enabled:true,origin:'https://example.test'}));
  assert.equal(adapter.transport,'api-mcp');
  const registry=new AgentRegistry().register(adapter),status=await registry.status();
  assert.equal(status[0].health.state,'unobserved');assert.equal(calls,1);
  await registry.status();const sendCheck=adapter.healthCheck();assert.equal(calls,1);
  finish({ready:true,connected:true});assert.equal((await sendCheck).state,'ready');
  assert.equal((await registry.status())[0].health.state,'ready');assert.equal(calls,1);
 }finally{rmSync(dir,{recursive:true,force:true});}
});
test('Poke bridge signatures are purpose-bound, reject changed payloads, stale requests, and browser origins',()=>{
 const key='a'.repeat(64),body=Buffer.from('{"action":"status"}'),now=Date.now(),headers=pokeBridgeHeaders(key,body,now);
 const request=new Request('https://example.test/api/hosted/poke-bridge',{method:'POST',headers,body});
 assert.equal(validPokeBridge(request,body,key,now),true);
 assert.equal(validPokeBridge(request,Buffer.from('{}'),key,now),false);
 assert.equal(validPokeBridge(request,body,key,now+60001),false);
 assert.equal(validPokeBridge(new Request(request.url,{method:'POST',headers:{...headers,Origin:'https://example.test'},body}),body,key,now),false);
 const old={...headers,'X-Autoss-Signature':gatewaySignature(key,headers['X-Autoss-Time'],headers['X-Autoss-Nonce'],body)};
 assert.equal(validPokeBridge(new Request(request.url,{method:'POST',headers:old,body}),body,key,now),false);
});
test('the last send authorization rejects a cancelled task, wrong project or changed prompt',()=>{
 const dir=mkdtempSync(join(tmpdir(),'autoss-poke-authorization-'));try{
  const session=createBusSession(dir,{id:randomUUID(),projectId:'alpha',title:'test',participants:['Poke']});
  const m=enqueueOwnerMessage(dir,session.id,'Poke','calc',randomUUID()),claimed=claimBusMessage(dir,m.id,'api-mcp')!;
  const input={id:m.id,sessionId:session.id,projectId:session.projectId,prompt:busWireMessage(claimed,session)};
  assert.equal(authorizePokeBus(dir,input),true);assert.equal(authorizePokeBus(dir,{...input,projectId:'other'}),false);
  assert.equal(authorizePokeBus(dir,{...input,prompt:'different'}),false);
  stopBusTask(dir,m.id);assert.equal(authorizePokeBus(dir,input),false);
 }finally{rmSync(dir,{recursive:true,force:true});}
});
test('real callback records map only to their exact project and pinned MCP request, without synthetic chat envelopes',()=>{
 const dir=mkdtempSync(join(tmpdir(),'autoss-poke-bus-'));try{
  const session=createBusSession(dir,{id:randomUUID(),projectId:'alpha',title:'test',participants:['Poke']});
  const m=enqueueOwnerMessage(dir,session.id,'Poke','calc',randomUUID());claimBusMessage(dir,m.id,'api-mcp');
  const at=new Date().toISOString(),event={id:randomUUID(),kind:'final' as const,text:'실제 결과 42',at,providerUser:'provider-account'};
  const job:CloudJob={id:m.id,project:'alpha',prompt:'calc',created:at,updated:at,state:'completed',events:[event],bus:{sessionId:session.id,projectId:'wrong'}};
  assert.throws(()=>syncPokeBusRecord(dir,job));assert.equal(readBus(dir).messages[0].work,'open');
  job.bus!.projectId='alpha';assert.equal(syncPokeBusRecord(dir,job),true);
  assert.equal(readBus(dir).messages[0].answer,event.text);
  assert.equal(readBus(dir).messages[0].receipt?.structured?.eventId,event.id);
  assert.doesNotMatch(readBus(dir).messages[0].receipt!.raw,/AH-DONE/);
  assert.equal(syncPokeBusRecord(dir,job),true);assert.equal(readBus(dir).messages.length,1);
 }finally{rmSync(dir,{recursive:true,force:true});}
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BackgroundProbe, retryDelay } from '../src/lib/background-probe';

const settle = () => new Promise<void>(resolve=>setImmediate(resolve));
test('a hung device never holds snapshots or starts duplicate probes',async()=>{
  const probe = new BackgroundProbe<{connected:boolean}>();
  let calls=0, finish!:(value:{connected:boolean})=>void;
  const load=()=>{calls++;return new Promise<{connected:boolean}>(resolve=>{finish=resolve;});};
  const healthy=(v:{connected:boolean})=>v.connected;
  assert.equal(probe.snapshot(load,healthy).checking,true);
  await settle();
  for(let i=0;i<100;i++)assert.equal(probe.snapshot(load,healthy).value,undefined);
  assert.equal(calls,1);
  finish({connected:true});await settle();
  assert.equal(probe.snapshot(load,healthy).value?.connected,true);
});
test('failed probes back off, retain evidence, and recover without retrying any command',async()=>{
  let now=0,calls=0,good=false;
  const probe=new BackgroundProbe<{connected:boolean}>(100,800);
  const load=async()=>{calls++;return{connected:good};};
  const healthy=(v:{connected:boolean})=>v.connected;
  const snapshot=()=>probe.snapshot(load,healthy,()=>now);
  snapshot();await settle();assert.equal(snapshot().nextCheckAt,100);
  now=99;snapshot();assert.equal(calls,1);
  now=100;snapshot();await settle();assert.equal(snapshot().nextCheckAt,300);
  now=300;good=true;snapshot();await settle();
  assert.equal(snapshot().failed,false);assert.equal(snapshot().nextCheckAt,400);
  assert.equal(calls,3);
});
test('a rejected probe does not leave readiness or an unhandled rejection',async()=>{
  const probe=new BackgroundProbe<boolean>();
  probe.snapshot(async()=>{throw Error('offline');},Boolean);
  await settle();
  const state=probe.snapshot(async()=>true,Boolean);
  assert.equal(state.failed,true);assert.equal(state.checking,false);assert.equal(state.value,undefined);
  assert.equal(retryDelay(30),300_000);
});

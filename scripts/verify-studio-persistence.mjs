import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { withStudioWorkspace, withStudioRunner } from '../dashboard/src/lib/studio-persistence.ts';

const require=createRequire(new URL('../dashboard/package.json',import.meta.url));
const {Pool}=require('pg');
const url=process.env.AUTOSS_STUDIO_DATABASE_URL;
if(!url||!process.env.AUTOSS_STUDIO_ENABLED)throw Error('Supply the dedicated Studio test database in the process environment.');
const first='foundation-check-'+randomUUID(),second='foundation-check-'+randomUUID();
const owners=[first,second];
const cleanup=new Pool({connectionString:url,max:1});
const checks=[];
try{
 const pairs=await withStudioWorkspace(first,store=>{
  store.renameWorkspace(first,'격리된 기반 검증');
  return ['Cue','Dot'].map(agent=>store.pair(first,agent));
 });
 const other=await withStudioWorkspace(second,store=>store.pair(second,'Cue'));
 for(const pair of pairs)await withStudioRunner(pair.token,store=>store.claim(pair.token));
 const input={id:randomUUID(),title:'합성 실행기 저장소 검증',goal:'서버 저장과 단계 전달만 검사한다. 실제 서비스로 발송하지 않는다.',members:[{agent:'Cue',role:'초안'},{agent:'Dot',role:'검토'}]};
 const starts=await Promise.all(Array.from({length:4},()=>withStudioWorkspace(first,store=>store.start(first,input))));
 assert.ok(starts.every(run=>run.id===input.id));
 assert.equal((await withStudioWorkspace(first,store=>store.snapshot(first))).runs.length,1);
 assert.equal((await withStudioWorkspace(second,store=>store.snapshot(second))).runs.length,0);
 checks.push('concurrent duplicate starts create one run','accounts remain isolated');
 const claims=await Promise.all(Array.from({length:4},()=>withStudioRunner(pairs[0].token,store=>store.claim(pairs[0].token))));
 assert.equal(claims.filter(result=>result.job).length,1);
 let firstJob=claims.find(result=>result.job).job;
 checks.push('concurrent claims lease one job');
 await assert.rejects(()=>withStudioRunner(other.token,store=>store.settle(other.token,{id:firstJob.id,lease:firstJob.lease,result:{text:'not mine',receiptId:randomUUID(),receivedAt:new Date().toISOString()}})),{status:409});
 checks.push('another account cannot reply to the leased job');
 for(const phase of ['work','review','final']){
  for(const [index,pair]of pairs.entries()){
   const job=phase==='work'&&index===0?firstJob:(await withStudioRunner(pair.token,store=>store.claim(pair.token))).job;
   assert.equal(job.phase,phase);
   const reply={id:job.id,lease:job.lease,result:{text:'[합성 저장소 검사] '+pair.agent+' '+phase,receiptId:randomUUID(),receivedAt:new Date().toISOString()}};
   await withStudioRunner(pair.token,store=>store.settle(pair.token,reply));
   await withStudioRunner(pair.token,store=>store.settle(pair.token,reply));
  }
 }
 const completed=await withStudioWorkspace(first,store=>store.snapshot(first));
 assert.equal(completed.runs[0].state,'done');
 assert.equal(completed.runs[0].jobs.filter(job=>job.result).length,6);
 for(const pair of pairs)assert.equal(JSON.stringify(completed).includes(pair.token),false);
 checks.push('three phases preserve six fixture replies','duplicate replies are idempotent','client snapshot contains no runner token');
 const modified=async()=>String((await cleanup.query('SELECT updated_at FROM autoss_studio_workspaces WHERE owner=$1',[first])).rows[0].updated_at);
 const before=await modified();
 await withStudioWorkspace(first,store=>store.snapshot(first));
 assert.equal(await modified(),before);
 checks.push('unchanged reads do not rewrite account state');
 await globalThis.studioDatabase.pool.end();delete globalThis.studioDatabase;
 assert.equal((await withStudioWorkspace(first,store=>store.snapshot(first))).runs[0].state,'done');
 checks.push('data survives a fresh database pool and in-memory store');
 await withStudioWorkspace(first,store=>store.revoke(first,'Cue'));
 await assert.rejects(()=>withStudioRunner(pairs[0].token,store=>store.runnerInfo(pairs[0].token)),{status:401});
 checks.push('revoked tokens cannot reconnect');
 console.log(JSON.stringify({ok:true,checks,realProviderMessagesSent:0,syntheticAccounts:2}));
}finally{
 if(!owners.every(owner=>/^foundation-check-[a-f0-9-]{36}$/.test(owner)))throw Error('Unsafe fixture cleanup');
 await cleanup.query("DELETE FROM autoss_studio_workspaces WHERE owner=ANY($1::text[])",[owners]);
 await cleanup.end();
 if(globalThis.studioDatabase){await globalThis.studioDatabase.pool.end();delete globalThis.studioDatabase;}
}

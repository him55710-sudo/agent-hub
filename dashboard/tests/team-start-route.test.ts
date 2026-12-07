import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {POST} from '../src/app/api/projects/route';
import {bindEgoBrowser,configureBrowser} from '../src/lib/browser-bridge';
import {writeTeamJson} from '../src/lib/team-feed';
import {readRuns} from '../src/lib/project-store';

test('collaboration checks only selected current connections and a retry returns the same accepted project after pause',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'hub-team-start-route-'));
 const keys=['AGENT_HUB_LOCAL_DIR','AGENT_HUB_OFFLINE_PREVIEW','AGENT_HUB_LOCAL_PORT'] as const;
 const old=Object.fromEntries(keys.map(key=>[key,process.env[key]]));
 process.env.AGENT_HUB_LOCAL_DIR=dir;process.env.AGENT_HUB_OFFLINE_PREVIEW='1';process.env.AGENT_HUB_LOCAL_PORT='39217';
 try{
  const url='https://chatgpt.com/dots/fixture-personal';
  bindEgoBrowser(dir,2,{Dot:{url,recipient:'Dot'}});
  writeTeamJson(dir,'ego-browser-state.json',{lastSeen:new Date().toISOString(),roles:{Dot:{ready:true,url,detail:'Fixture connection'}}});
  const id=randomUUID(),brief='요청한 실제 기획안을 작성하세요.';
  const call=(requestId:string)=>POST(new Request('http://127.0.0.1:39217/api/projects',{method:'POST',
   headers:{Origin:'http://127.0.0.1:39217','Content-Type':'application/json'},
   body:JSON.stringify({action:'collaborate',id:requestId,brief,project:'hub',roles:['Dot']})}));
  const first=await call(id);assert.equal(first.status,202);
  assert.deepEqual((await first.json()).run.turns[0].roles,['Dot']);
  configureBrowser(dir,'pause');
  const retry=await call(id);assert.equal(retry.status,202);assert.equal((await retry.json()).run.id,id);
  const blocked=await call(randomUUID());assert.equal(blocked.status,409);assert.match((await blocked.json()).error,/Dot.*전달 재개/);
  assert.equal(readRuns(dir).length,1);
  configureBrowser(dir,'resume');
  const next=await call(randomUUID());assert.equal(next.status,202);assert.equal(readRuns(dir).length,2);
 }finally{
  for(const key of keys)if(old[key]===undefined)delete process.env[key];else process.env[key]=old[key];
  rmSync(dir,{recursive:true,force:true});
 }
});

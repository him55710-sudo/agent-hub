import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { StudioStore } from "../src/lib/studio-store";
import { studioDownload } from "../src/lib/studio-download";
import { createHash } from "node:crypto";

test("large record downloads stream intact UTF-8 bytes without a buffered content length",async()=>{
  const bytes=new TextEncoder().encode("한글💡".repeat(600000)),response=studioDownload(bytes,"records.json","application/json");
  assert.ok(bytes.length>4.5*1024*1024);assert.equal(response.headers.get("content-length"),null);
  const reader=response.body!.getReader(),hash=createHash("sha256");let parts=0,length=0;
  for(;;){const chunk=await reader.read();if(chunk.done)break;hash.update(chunk.value);length+=chunk.value.length;parts++;}
  assert.ok(parts>1);assert.equal(length,bytes.length);assert.equal(hash.digest("hex"),createHash("sha256").update(bytes).digest("hex"));
});

function setup(store: StudioStore, owner: string) {
  const tokens=["Cue","Dot"].map(agent=>store.pair(owner,agent).token);
  tokens.forEach(token=>store.claim(token));
  const run=store.start(owner,{id:randomUUID(),title:"Lifecycle fixture",goal:"Synthetic verification only",members:[{agent:"Cue",role:"Draft"},{agent:"Dot",role:"Review"}]});
  return {tokens,run};
}
test("deleting one paused goal removes leases and frees history without touching other accounts",()=>{
  const store=new StudioStore(":memory:");
  try{
    const first=setup(store,"one"),second=setup(store,"two"),job=store.claim(first.tokens[0]).job!;
    assert.throws(()=>store.deleteRun("two",first.run.id),{status:404});
    assert.throws(()=>store.deleteRun("one",first.run.id),{status:409});
    store.pause("one",first.run.id,true);
    store.deleteRun("one",first.run.id);
    assert.equal(store.snapshot("one").runs.length,0);
    assert.equal(store.exportWorkspace("one").tables.studio_jobs.length,0);
    assert.equal(store.snapshot("two").runs[0].id,second.run.id);
    assert.throws(()=>store.settle(first.tokens[0],{id:job.id,lease:job.lease}),{status:409});
  }finally{store.close();}
});
test("customer exports include full history and replies but no credentials, prompts or lease capabilities",()=>{
  const store=new StudioStore(":memory:");
  try{
    const {tokens,run}=setup(store,"one"),job=store.claim(tokens[0]).job!;
    store.settle(tokens[0],{id:job.id,lease:job.lease,result:{text:"Synthetic receipt",receiptId:randomUUID(),receivedAt:new Date().toISOString()}});
    for(let i=0;i<31;i++)store.start("one",{id:randomUUID(),title:"History "+i,goal:"fixture",members:run.members});
    assert.equal(store.snapshot("one").runs.length,30);
    const exported=store.exportForUser("one"),text=JSON.stringify(exported);
    assert.equal(exported.runs.length,32);
    assert.ok(text.includes("Synthetic receipt"));
    for(const secret of [...tokens,job.lease])assert.ok(!text.includes(secret));
    assert.doesNotMatch(text,/"(?:digest|lease|prompt|owner)":/);
    assert.equal(store.exportForUser("two").runs.length,0);
  }finally{store.close();}
});
test("workspace reset revokes every runner and preserves another customer's data after a restore",()=>{
  const store=new StudioStore(":memory:");
  try{
    const first=setup(store,"one"),second=setup(store,"two"),job=store.claim(first.tokens[0]).job!;
    store.addLocalAgent("one",{name:"Local fixture",model:"gemma3:4b"});
    store.deleteWorkspaceData("one");
    for(const token of first.tokens)assert.throws(()=>store.runnerInfo(token),{status:401});
    const exported=store.exportWorkspace("one");
    assert.ok(Object.values(exported.tables).every(rows=>rows.length===0));
    const restored=new StudioStore(":memory:");
    try{restored.restoreWorkspace("one",exported);assert.equal(restored.snapshot("one").connections.length,0);}
    finally{restored.close();}
    assert.equal(store.snapshot("two").runs[0].id,second.run.id);
    assert.ok(store.runnerInfo(second.tokens[0]).workspaceId);
    assert.throws(()=>store.settle(first.tokens[0],{id:job.id,lease:job.lease}),{status:401});
  }finally{store.close();}
});
test("a runner can revoke only its own bound connection",()=>{
  const store=new StudioStore(":memory:");
  try{
    const {tokens}=setup(store,"one"),other=setup(store,"two");
    store.disconnectRunner(tokens[0]);
    assert.throws(()=>store.runnerInfo(tokens[0]),{status:401});
    assert.equal(store.runnerInfo(tokens[1]).agent,"Dot");
    assert.equal(store.runnerInfo(other.tokens[0]).agent,"Cue");
  }finally{store.close();}
});

import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, existsSync } from "node:fs";
import {gunzipSync} from "node:zlib";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { executeRemoteCommand } from "../src/lib/remote-worker";
import { remotePath, type RemoteCommand } from "../src/lib/remote-protocol";

test("remote paths stay in application APIs and exclude authentication and pairing", () => {
  for (const path of ["/api/projects?run=x", "/api/approvals", "/api/live/events", "/api/project-files?id=x"]) assert.equal(remotePath(path),true);
  for (const path of ["https://other.test/api/projects", "//other.test/api/x", "/api/../secret", "/api/%2e%2e/x", "/api/x\\y", "/api/auth/session", "/api/hosted/device", "/api/hosted-link", "/api/remote-link", "/api/studio-bridge"]) assert.equal(remotePath(path),false);
});

test("repeated large reads use independent HTTP and leave no execution receipts",async()=>{
  const dir=mkdtempSync(join(tmpdir(),'autoss-large-read-'));
  const text='원문 기록 '.repeat(400000);
  let reads=0;
  const server=createServer((_request,response)=>{reads++;response.setHeader('Content-Type','text/plain; charset=utf-8');response.end(text);});
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  const oldPort=process.env.AGENT_HUB_LOCAL_PORT,originalFetch=globalThis.fetch;
  process.env.AGENT_HUB_LOCAL_PORT=String((server.address() as {port:number}).port);
  globalThis.fetch=async()=>{throw Error('request-scoped fetch must not be used for loopback');};
  try {
    for(let i=0;i<2;i++){
      const result=await executeRemoteCommand(dir,{id:randomUUID(),device:'direct',method:'GET',path:'/api/projects',body:'',created:Date.now(),expires:Date.now()+30000});
      assert.equal(result.status,200);
      assert.equal(gunzipSync(Buffer.from(result.body,'base64')).toString(),text);
    }
    assert.equal(reads,2);
    assert.equal(existsSync(join(dir,'remote-requests')),false);
  } finally {
    globalThis.fetch=originalFetch;
    if(oldPort===undefined)delete process.env.AGENT_HUB_LOCAL_PORT;else process.env.AGENT_HUB_LOCAL_PORT=oldPort;
    await new Promise<void>(resolve=>server.close(()=>resolve()));rmSync(dir,{recursive:true,force:true});
  }
});
test("a retried command preserves its result and executes a mutation once", async () => {
  const dir = mkdtempSync(join(tmpdir(),"autoss-remote-test-"));
  let mutations = 0;
  const server = createServer((request,response) => {
    mutations++;
    assert.equal(request.headers.origin,"http://127.0.0.1:"+(server.address() as {port:number}).port);
    response.setHeader("Content-Type","application/json");
    response.end(JSON.stringify({ok:true,approval:"recorded"}));
  });
  await new Promise<void>(resolve=>server.listen(0,"127.0.0.1",resolve));
  const oldPort = process.env.AGENT_HUB_LOCAL_PORT;
  process.env.AGENT_HUB_LOCAL_PORT = String((server.address() as {port:number}).port);
  try {
    const command: RemoteCommand = {id:randomUUID(),device:randomUUID(),method:"POST",path:"/api/approvals",
      contentType:"application/json",body:Buffer.from('{"decision":"APPROVED"}').toString("base64"),created:Date.now(),expires:Date.now()+30000};
    const first = await executeRemoteCommand(dir,command);
    assert.equal(first.status,200);
    assert.equal(JSON.stringify(await executeRemoteCommand(dir,command)),JSON.stringify(first));
    assert.equal(mutations,1);
    const expired = await executeRemoteCommand(dir,{...command,id:randomUUID(),expires:Date.now()-1000});
    assert.equal(expired.status,408);
    assert.equal(mutations,1);
    const uncertain = {...command,id:randomUUID()};
    mkdirSync(join(dir,"remote-requests"),{recursive:true});
    writeFileSync(join(dir,"remote-requests",uncertain.id+".json"),JSON.stringify({state:"executing"}));
    assert.equal((await executeRemoteCommand(dir,uncertain)).status,409);
    assert.equal(mutations,1);
  } finally {
    if(oldPort===undefined)delete process.env.AGENT_HUB_LOCAL_PORT;else process.env.AGENT_HUB_LOCAL_PORT=oldPort;
    await new Promise<void>(resolve=>server.close(()=>resolve()));
    rmSync(dir,{recursive:true,force:true});
  }
});

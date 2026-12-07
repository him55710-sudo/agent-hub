import {test} from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve,sep} from "node:path";
import {cachedServiceScreen} from "../src/lib/service-screen";
import {GET as readScreen,POST as controlScreen} from "../src/app/api/service-screen/route";
import {GET as streamScreens} from "../src/app/api/service-screen/stream/route";
test("screen cache restores the actual capture and rejects metadata outside its frame folder",()=>{
  const dir=mkdtempSync(join(tmpdir(),"kirio-frame-test-")),folder=join(dir,"screen-frames");mkdirSync(folder);
  try{
    const png=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0QAAAABJRU5ErkJggg==","base64");
    writeFileSync(join(folder,"Cue-a1.png"),png);
    writeFileSync(join(folder,"Cue.json"),JSON.stringify({file:"Cue-a1.png",at:"2026-11-26T18:00:00Z",source:"Cue"}));
    assert.deepEqual(cachedServiceScreen(dir,"Cue")?.image,png);
    writeFileSync(join(folder,"Vooy-a1.png"),png.subarray(0,-8));
    writeFileSync(join(folder,"Vooy.json"),JSON.stringify({file:"Vooy-a1.png",at:"a",source:"com.vooy.mobile"}));
    assert.equal(cachedServiceScreen(dir,"Vooy"),undefined);
    writeFileSync(join(folder,"Poke-a1.png"),png);
    writeFileSync(join(folder,"Poke.json"),JSON.stringify({file:"Poke-a1.png",at:"a",source:"Poke Notion 회신 원본"}));
    assert.equal(cachedServiceScreen(dir,"Poke"),undefined);
    writeFileSync(join(folder,"Poke.json"),JSON.stringify({file:"Poke-a1.png",at:"a",source:"Poke Telegram 실제 대화"}));
    assert.deepEqual(cachedServiceScreen(dir,"Poke")?.image,png);
    writeFileSync(join(dir,"private.png"),"never show");
    writeFileSync(join(folder,"Pickle.json"),JSON.stringify({file:"../private.png",at:"a",source:"b"}));
    assert.equal(cachedServiceScreen(dir,"Pickle"),undefined);
    assert.equal(cachedServiceScreen(dir,"../private"),undefined);
  }finally{
    assert.ok(resolve(dir).startsWith(resolve(tmpdir())+sep));rmSync(dir,{recursive:true,force:true});
  }
});

test("screen input requires a current frame and a loopback-origin request",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"kirio-screen-input-"));
  const original=process.env.AGENT_HUB_LOCAL_DIR;
  process.env.AGENT_HUB_LOCAL_DIR=dir;
  try{
    const body=JSON.stringify({role:"Cue",action:"pointer",id:"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",pointer:{kind:"tap",x:0.5,y:0.5}});
    const local="http://127.0.0.1:"+(process.env.AGENT_HUB_LOCAL_PORT||"39217");
    function request(origin:string){return new Request(local+"/api/service-screen",{method:"POST",headers:{origin},body});}
    assert.equal((await controlScreen(request("https://web.example"))).status,403);
    const result=await controlScreen(request(local));
    assert.equal(result.status,409);
    assert.match((await result.json()).error,/오래됐습니다/);
    const abort=new AbortController();
    const stream=streamScreens(new Request(local+"/api/service-screen/stream?role=Cue",{signal:abort.signal}));
    const reader=stream.body!.pipeThrough(new TextDecoderStream()).getReader();
    try{
      assert.equal(JSON.parse((await reader.read()).value!).type,"ready");
      const next=JSON.parse((await reader.read()).value!);
      assert.equal(next.role,"Cue");
      assert.equal(next.type,"issue");
    }finally{abort.abort();await reader.cancel().catch(()=>{});}
  }finally{
    if(original===undefined)delete process.env.AGENT_HUB_LOCAL_DIR;
    else process.env.AGENT_HUB_LOCAL_DIR=original;
    assert.ok(resolve(dir).startsWith(resolve(tmpdir())+sep));rmSync(dir,{recursive:true,force:true});
  }
});

test("reading a saved frame leaves its capture time intact and skips an unchanged image",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"kirio-screen-read-")),folder=join(dir,"screen-frames");
  const original=process.env.AGENT_HUB_LOCAL_DIR;
  process.env.AGENT_HUB_LOCAL_DIR=dir;
  try{
    mkdirSync(folder);
    const png=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0QAAAABJRU5ErkJggg==","base64");
    const at="2026-11-26T18:00:00Z",source="개인 Dot 웹";
    writeFileSync(join(folder,"Dot-a1.png"),png);
    writeFileSync(join(folder,"Dot.json"),JSON.stringify({file:"Dot-a1.png",at,source}));
    const url=new URL("http://127.0.0.1/api/service-screen?role=Dot");
    const first=await readScreen(new Request(url));
    assert.equal(first.status,200);
    assert.equal(first.headers.get("x-agent-hub-captured-at"),at);
    assert.equal(decodeURIComponent(first.headers.get("x-agent-hub-source")!),source);
    assert.deepEqual(Buffer.from(await first.arrayBuffer()),png);
    url.searchParams.set("after",at);
    const unchanged=await readScreen(new Request(url));
    assert.equal(unchanged.status,204);
    assert.equal(unchanged.headers.get("x-agent-hub-captured-at"),at);
    assert.equal((await unchanged.arrayBuffer()).byteLength,0);
  }finally{
    if(original===undefined)delete process.env.AGENT_HUB_LOCAL_DIR;
    else process.env.AGENT_HUB_LOCAL_DIR=original;
    assert.ok(resolve(dir).startsWith(resolve(tmpdir())+sep));rmSync(dir,{recursive:true,force:true});
  }
});

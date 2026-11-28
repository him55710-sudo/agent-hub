import test from "node:test";
import assert from "node:assert/strict";
import {runInNewContext} from "node:vm";
import {sendPokeMessage} from "../src/lib/poke";
import {egoScript} from "../src/lib/ego-script";

test("Poke forwards rich JSON unchanged and only an explicit provider receipt counts",async t=>{
  const local=process.env.AGENT_HUB_LOCAL_DIR,key=process.env.POKE_API_KEY;
  delete process.env.AGENT_HUB_LOCAL_DIR;process.env.POKE_API_KEY="fixture";
  t.after(()=>{if(local===undefined)delete process.env.AGENT_HUB_LOCAL_DIR;else process.env.AGENT_HUB_LOCAL_DIR=local;
    if(key===undefined)delete process.env.POKE_API_KEY;else process.env.POKE_API_KEY=key;});
  const sent:unknown[]=[];let accepted=true;
  t.mock.method(globalThis,"fetch",async(url:string,options:RequestInit)=>{
    assert.equal(url,"https://poke.com/api/v1/inbound/api-message");sent.push(JSON.parse(String(options.body)));
    return Response.json({success:accepted});
  });
  const payload={context:{project:"fixture",participants:["Poke","Vooy"]},message:"자료 정리"};
  assert.deepEqual(await sendPokeMessage(payload),{ok:true});
  accepted=false;assert.equal((await sendPokeMessage("test")).ok,false);
  assert.deepEqual(sent,[payload,{message:"test"}]);
});
test("Vooy previews the designated desktop site and reports a login redirect",async()=>{
  const target="https://app.vooy.com/ko/recipes/store";
  for(const redirected of [false,true]){
    let saved=false;const output:string[]=[];
    const page={url:async()=>redirected?"https://app.vooy.com/ko/login":target,goto:async(url:string)=>assert.equal(url,target),screenshot:async()=>{saved=true;}};
    const task={pages:async()=>[],tabs:async()=>[],newPage:async()=>page};
    const code=egoScript({spaceId:1,bindings:{},previewUrl:target,action:"preview",screenshotPath:"fixture.png"},"");
    await runInNewContext("(async()=>{"+code+"})()",{listTaskSpaces:async()=>[{id:1,ownership:"agent"}],taskSpace:async()=>task,process:{exitCode:0},console:{log:(line:string)=>output.push(line)}});
    assert.equal(saved,!redirected);
    if(redirected)assert.match(output.join(""),/로그인/);
  }
});


test("Poke no longer accepts a Notion roundtable as its service screen",async()=>{
 const id="421f4aa1401481ffbb5ce9e412bdf442";
 for(const url of ["https://app.notion.com/p/"+id,"https://evil.example/p/"+id,"https://app.notion.com/login"]){
  let saved=false;const output:string[]=[];
  const page={url:async()=>url,goto:async()=>{},screenshot:async()=>{saved=true;}};
  const task={pages:async()=>[page],tabs:async()=>[],newPage:async()=>{assert.notEqual(url,"https://app.notion.com/p/"+id);return page;}};
  const code=egoScript({spaceId:1,bindings:{},previewUrl:"https://www.notion.so/"+id,action:"preview",screenshotPath:"fixture.png"},"");
  await runInNewContext("(async()=>{"+code+"})()",{URL,listTaskSpaces:async()=>[{id:1,ownership:"agent"}],taskSpace:async()=>task,process:{exitCode:0},console:{log:(line:string)=>output.push(line)}});
  assert.equal(saved,false);
 }
});

test("Poke captures only its verified Telegram conversation and crops unrelated chat navigation",async()=>{
 const target="https://web.telegram.org/k/#@interaction_poke_bot";
 for(const [url,name] of [[target,"Poke 🌴 bot"],[target,"Other bot"],["https://web.telegram.org/k/","Poke bot"]]){
  let saved:any;const output:string[]=[];
  const chat={querySelector:(s:string)=>s===".chat-info"?{textContent:name}:s===".chat-info-container"?{getBoundingClientRect:()=>({x:400,y:10,width:680,right:1080})}:{getBoundingClientRect:()=>({x:396,width:688,right:1084,bottom:780})}};
  const document={querySelector:(s:string)=>s.includes("Go to latest")?null:s.endsWith(".chat-info")?{textContent:name}:chat};
  const page={url:async()=>url,goto:async()=>{},waitForFunction:async()=>{},evaluate:async(fn:Function,arg?:unknown)=>runInNewContext('('+fn.toString()+')(arg)',{arg,document,location:{href:url},innerWidth:1200,innerHeight:800}),screenshot:async(options:any)=>{saved=options;}};
  const task={pages:async()=>[page],tabs:async()=>[],newPage:async()=>page};
  const code=egoScript({spaceId:1,bindings:{},previewUrl:target,action:"preview",screenshotPath:"fixture.png"},"");
  await runInNewContext("(async()=>{"+code+"})()",{listTaskSpaces:async()=>[{id:1,ownership:"agent"}],taskSpace:async()=>task,process:{exitCode:0},console:{log:(line:string)=>output.push(line)}});
  assert.equal(!!saved,url===target&&name.startsWith("Poke"));
  if(saved)assert.deepEqual(JSON.parse(JSON.stringify(saved.clip)),{x:396,y:10,width:688,height:770});
 }
});

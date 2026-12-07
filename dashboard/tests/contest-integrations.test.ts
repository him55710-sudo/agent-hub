import test from "node:test";
import assert from "node:assert/strict";
import {constants,runInNewContext} from "node:vm";
import {existsSync,mkdtempSync,readFileSync,rmdirSync,unlinkSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {sendPokeMessage} from "../src/lib/poke";
import {egoScript} from "../src/lib/ego-script";
const fixturePng="iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0QAAAABJRU5ErkJggg==";
async function runPreview(code:(path:string)=>string,task:object){
 const folder=mkdtempSync(join(tmpdir(),"autoss-preview-fixture-")),path=join(folder,"frame.png"),output:string[]=[];
 try{
  await runInNewContext("(async()=>{"+code(path)+"})()",{Buffer,listTaskSpaces:async()=>[{id:1,ownership:"agent"}],
    taskSpace:async()=>task,process:{exitCode:0},console:{log:(line:string)=>output.push(line)}},
    {importModuleDynamically:constants.USE_MAIN_CONTEXT_DEFAULT_LOADER});
  const published=JSON.parse(output[0].slice("AH_EGO_JSON ".length));
  return {published,frame:published.ready?readFileSync(path).toString("base64"):undefined};
 }finally{
  if(existsSync(path))unlinkSync(path);
  rmdirSync(folder);
 }
}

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
    let navigated=false;
    const href=redirected?"https://app.vooy.com/ko/login":target;
    const page={label:"fixture-Vooy",url:async()=>href,goto:async(url:string)=>{assert.equal(url,target);navigated=true;},
      evaluate:async(fn:Function,arg?:unknown)=>runInNewContext('('+fn.toString()+')(arg)',{arg,location:{href},innerWidth:1200,innerHeight:800}),
      cdp:async(method:string)=>{assert.equal(method,"Page.captureScreenshot");return {data:fixturePng};}};
    const task={tabs:async()=>navigated?[{label:page.label,url:href}]:[],newPage:async()=>page};
    const result=await runPreview(screenshotPath=>egoScript({spaceId:1,bindings:{},previewUrl:target,action:"preview",screenshotPath},""),task);
    assert.equal(result.frame,redirected?undefined:fixturePng);
    if(redirected)assert.match(result.published.error,/주소가 바뀌었습니다/);
  }
});


test("Poke no longer accepts a Notion roundtable as its service screen",async()=>{
 const id="421f4aa1401481ffbb5ce9e412bdf442";
 for(const url of ["https://app.notion.com/p/"+id,"https://evil.example/p/"+id,"https://app.notion.com/login"]){
  let saved=false;const output:string[]=[];
  const page={label:"fixture-invalid",url:async()=>url,goto:async()=>{},screenshot:async()=>{saved=true;}};
  const task={pages:async()=>[page],tabs:async()=>[],newPage:async()=>{assert.notEqual(url,"https://app.notion.com/p/"+id);return page;}};
  const code=egoScript({spaceId:1,bindings:{},previewUrl:"https://www.notion.so/"+id,action:"preview",screenshotPath:"fixture.png"},"");
  await runInNewContext("(async()=>{"+code+"})()",{URL,listTaskSpaces:async()=>[{id:1,ownership:"agent"}],taskSpace:async()=>task,process:{exitCode:0},console:{log:(line:string)=>output.push(line)}});
  assert.equal(saved,false);
 }
});

test("Poke captures only its verified Telegram conversation and crops unrelated chat navigation",async()=>{
 const target="https://web.telegram.org/k/#@interaction_poke_bot";
 for(const [url,name] of [[target,"Poke 🌴 bot"],[target,"Other bot"],["https://web.telegram.org/k/","Poke bot"]]){
  let clip:unknown;
  const chat={querySelectorAll:()=>[],querySelector:(s:string)=>s===".chat-info"?{textContent:name}:s===".chat-info-container"?{getBoundingClientRect:()=>({x:400,y:10,width:680,right:1080})}:{getBoundingClientRect:()=>({x:396,width:688,right:1084,bottom:780})}};
  const document={querySelector:(s:string)=>s.includes("Go to latest")?null:s.endsWith(".chat-info")?{textContent:name}:chat};
  const page={label:"fixture-Poke",evaluate:async(fn:Function,arg?:unknown)=>runInNewContext('('+fn.toString()+')(arg)',{arg,document,location:{href:url},innerWidth:1200,innerHeight:800}),
    cdp:async(method:string,options:{clip:unknown})=>{assert.equal(method,"Page.captureScreenshot");clip=options.clip;return {data:fixturePng};}};
  const task={tabs:async()=>[{label:page.label,url}],page:()=>page,newPage:async()=>assert.fail("must reuse the existing tab")};
  const result=await runPreview(screenshotPath=>egoScript({spaceId:1,bindings:{},previewUrl:target,action:"preview",existingOnly:true,screenshotPath},""),task);
  assert.equal(result.frame,url===target&&name.startsWith("Poke")?fixturePng:undefined);
  if(clip)assert.deepEqual(JSON.parse(JSON.stringify(clip)),{x:396,y:10,width:688,height:770,scale:1});
 }
});

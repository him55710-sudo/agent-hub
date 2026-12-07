import {test} from "node:test";
import assert from "node:assert/strict";
import {existsSync,mkdirSync,mkdtempSync,readFileSync,writeFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {configureTelegram,createTelegramPoller,parseTelegramCommand,telegramState,telegramToken} from "../src/lib/telegram-hub";
import {pokeReady,sendPokeMessage} from "../src/lib/poke";

test("host credentials keep Telegram ownership and progress when the same bot moves hosts", async t => {
  const dir=mkdtempSync(join(tmpdir(),"kirio-telegram-test-"));
  const credentials=join(dir,"credentials"), data=join(dir,"data");
  const original=process.env.CREDENTIALS_DIRECTORY;
  t.after(()=>{
    if(original===undefined)delete process.env.CREDENTIALS_DIRECTORY;
    else process.env.CREDENTIALS_DIRECTORY=original;
    rmSync(dir,{recursive:true,force:true});
  });
  mkdirSync(credentials); mkdirSync(data);
  process.env.CREDENTIALS_DIRECTORY=credentials;
  const token="12345:"+("z".repeat(32));
  const path=join(data,"telegram-hub.json");
  const initial={enabled:true,generation:"old-generation",username:"same_bot",owner:77,
    groups:[-10000077],contestRoom:{chatId:-10000077,topicId:9},offset:171,
    requests:[{id:"saved-request",role:"Team",state:"waiting"}]};
  writeFileSync(path,JSON.stringify(initial));
  writeFileSync(join(credentials,"telegram-token"),token+"\n");
  await assert.rejects(telegramToken(data,async()=>({id:90909,username:"other_bot"})),/일치하지 않습니다/);
  let identityChecks=0;
  const inspect=async()=>{identityChecks++;return {id:12345,username:"same_bot"};};
  assert.equal(await telegramToken(data,inspect),token);
  assert.equal(await telegramToken(data,inspect),token);
  assert.equal(identityChecks,1);

  const methods:string[]=[];
  t.mock.method(globalThis,"fetch",async (url:URL | RequestInfo)=>{
    const method=String(url).split("/").at(-1)!;
    methods.push(method);
    assert.ok(method==="getMe"||method==="getWebhookInfo");
    return Response.json({ok:true,result:method==="getMe"?{id:12345,username:"same_bot"}:{url:""}});
  });
  await assert.rejects(configureTelegram(data,"12345:"+("b".repeat(32))),/서버에서 관리/);
  const moved=await configureTelegram(data);
  assert.deepEqual(moved,{...initial,botId:12345,issue:undefined});
  assert.deepEqual(methods,["getMe","getWebhookInfo"]);
  assert.equal(readFileSync(path,"utf8").includes(token),false);
  assert.equal(existsSync(join(dir,"connections","telegram-hub-key.json")),false);

  const fresh=await configureTelegram(join(dir,"fresh"));
  assert.equal(fresh.botId,12345);
  assert.ok(fresh.pairCode);
  assert.equal(fresh.owner,undefined);
});

test("the local project engine accepts a managed Poke credential without writing it to state", async t => {
  const dir=mkdtempSync(join(tmpdir(),"kirio-poke-credential-"));
  const previous={credential:process.env.CREDENTIALS_DIRECTORY,local:process.env.AGENT_HUB_LOCAL_DIR,
    key:process.env.POKE_API_KEY};
  t.after(()=>{
    for(const [key,value] of [["CREDENTIALS_DIRECTORY",previous.credential],["AGENT_HUB_LOCAL_DIR",previous.local],["POKE_API_KEY",previous.key]] as const){
      if(value===undefined)delete process.env[key];else process.env[key]=value;
    }
    rmSync(dir,{recursive:true,force:true});
  });
  const credentials=join(dir,"credentials"),data=join(dir,"data"),key="fake-poke-host-key";
  mkdirSync(credentials);
  writeFileSync(join(credentials,"poke-api-key"),key);
  process.env.CREDENTIALS_DIRECTORY=credentials;
  process.env.AGENT_HUB_LOCAL_DIR=data;
  delete process.env.POKE_API_KEY;
  assert.equal(pokeReady(),true);
  t.mock.method(globalThis,"fetch",async (_url:URL | RequestInfo,init?:RequestInit)=>{
    assert.equal(new Headers(init?.headers).get("Authorization"),"Bearer "+key);
    return Response.json({success:true});
  });
  assert.deepEqual(await sendPokeMessage("fixture"),{ok:true});
  assert.equal(readFileSync(join(data,"poke-last-status.json"),"utf8").includes(key),false);
});

test("selecting an agent routes a subsequent plain message and persists across polls",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"kirio-telegram-test-"));const launched:object[]=[],sent:object[]=[];
  let updates=[{update_id:1,message:{text:"/poke",from:{id:77},chat:{id:77,type:"private"}}}];
  try{
    writeFileSync(join(dir,"telegram-hub.json"),JSON.stringify({enabled:true,generation:"a",username:"test",owner:77,requests:[]}));
    const io={token:async()=>"fake",call:async(_key:string,method:string,payload?:object)=>{if(method==="getUpdates")return updates;sent.push(payload||{});return {};}};
    await createTelegramPoller(dir,()=>assert.fail("selection is not work"),io)();
    assert.equal(telegramState(dir).activeRole,"Poke");assert.equal(sent.length,1);
    updates=[{update_id:2,message:{text:"17+26",from:{id:77},chat:{id:77,type:"private"}}}];
    await createTelegramPoller(dir,(_id,role,brief)=>launched.push({role,brief}),io)();
    assert.deepEqual(launched,[{role:"Poke",brief:"17+26"}]);
    updates=[{update_id:3,message:{text:"/unsupported hello",from:{id:77},chat:{id:77,type:"private"}}}];
    await createTelegramPoller(dir,()=>assert.fail("unknown commands must not reach the agent"),io)();
    assert.equal(sent.length,3);
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test("a successful Telegram poll clears a recovered connection error",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"kirio-telegram-test-"));let offline=true;
  try{
    writeFileSync(join(dir,"telegram-hub.json"),JSON.stringify({enabled:true,generation:"a",owner:77,requests:[]}));
    const poll=createTelegramPoller(dir,()=>assert.fail("no work requested"),{token:async()=>"fake",call:async()=>{if(offline)throw Error("offline");return [];}});
    await poll();assert.ok(telegramState(dir).issue);
    offline=false;await poll();assert.equal(telegramState(dir).issue,undefined);
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test("Telegram accepts only supported agent commands with bounded, nonempty requests",()=>{
  assert.deepEqual(parseTelegramCommand("/Vooy@KirioBot 첫 줄\n두 번째"),{role:"Vooy",brief:"첫 줄\n두 번째"});
  assert.equal(parseTelegramCommand("/cue   "),undefined);
  assert.equal(parseTelegramCommand("/unknown hello"),undefined);
  assert.throws(()=>parseTelegramCommand("/poke "+"a".repeat(2001)));
});

test("Telegram ignores strangers and groups, deduplicates updates, and sends a completed reply only once",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"kirio-telegram-test-"));
  const launched:{id:string;role:string;brief:string}[]=[],sent:object[]=[];
  const message=(id:number,who:number,type="private")=>({update_id:id,message:{text:"/cue hello",from:{id:who},chat:{id:who,type}}});
  let updates=[message(1,999),message(2,77,"group"),message(3,77)];
  try{
    writeFileSync(join(dir,"telegram-hub.json"),JSON.stringify({enabled:true,generation:"a",username:"test",owner:77,requests:[]}));
    const poll=createTelegramPoller(dir,(id,role,brief)=>{launched.push({id,role,brief});},{
      token:async()=> "fake",
      call:async(_key,method,payload)=>{if(method==="getUpdates")return updates;sent.push(payload||{});return {};},
    });
    await poll();await poll();
    assert.equal(launched.length,1);assert.equal(launched[0].role,"Cue");assert.equal(sent.length,1);
    writeFileSync(join(dir,"projects.json"),JSON.stringify([{id:launched[0].id,stages:[{role:"Cue",status:"done",result:"실제 회신"}]}]));
    updates=[];await poll();await poll();
    assert.deepEqual(sent.at(-1),{chat_id:77,text:"Cue\n실제 회신"});assert.equal(sent.length,2);
    assert.equal(telegramState(dir).requests[0].state,"sent");
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test("Telegram keeps an ambiguous send for manual inspection instead of sending again",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"kirio-telegram-test-"));let sends=0;
  try{
    writeFileSync(join(dir,"telegram-hub.json"),JSON.stringify({enabled:true,generation:"a",owner:77,requests:[{id:"r",role:"Dot",state:"waiting"}]}));
    writeFileSync(join(dir,"projects.json"),JSON.stringify([{id:"r",stages:[{role:"Dot",status:"done",result:"done"}]}]));
    const poll=createTelegramPoller(dir,()=>assert.fail("no request"),{token:async()=>"fake",call:async(_key,method)=>{
      if(method==="getUpdates")return [];sends++;throw Error("connection lost after delivery");
    }});
    await poll();await poll();assert.equal(sends,1);assert.equal(telegramState(dir).requests[0].state,"uncertain");
    assert.match(telegramState(dir).issue||"",/답장 전송 결과 확인 필요/);
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test("Pausing during a Telegram poll prevents queued work from starting",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"kirio-telegram-test-"));
  try{
    const state={enabled:true,generation:"a",owner:77,requests:[]};
    writeFileSync(join(dir,"telegram-hub.json"),JSON.stringify(state));
    const poll=createTelegramPoller(dir,()=>assert.fail("paused"),{token:async()=>"fake",call:async()=>{
      writeFileSync(join(dir,"telegram-hub.json"),JSON.stringify({...state,enabled:false}));
      return [{update_id:4,message:{text:"/dot hello",from:{id:77},chat:{id:77,type:"private"}}}];
    }});
    await poll();assert.equal(telegramState(dir).requests.length,0);
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test("Pairing requires the unexpired secret link in a private conversation",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"kirio-telegram-test-"));let text="/start wrong";let sent=0;
  try{
    writeFileSync(join(dir,"telegram-hub.json"),JSON.stringify({enabled:true,generation:"a",pairCode:"secret",pairExpires:Date.now()+60000,requests:[]}));
    const poll=createTelegramPoller(dir,()=>assert.fail("not an agent request"),{token:async()=>"fake",call:async(_key,method)=>{
      if(method==="getUpdates")return [{update_id:text==="/start wrong"?1:2,message:{text,from:{id:77},chat:{id:77,type:"private"}}}];sent++;return {};
    }});
    await poll();assert.equal(telegramState(dir).owner,undefined);assert.equal(sent,0);
    text="/start secret";await poll();assert.equal(telegramState(dir).owner,77);assert.equal(sent,1);assert.equal(telegramState(dir).pairCode,undefined);
  }finally{rmSync(dir,{recursive:true,force:true});}
});


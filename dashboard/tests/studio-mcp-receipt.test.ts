import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, relative, isAbsolute, sep } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";

test("the shipped runner consumes bound Poke MCP final and approval receipts without treating progress as completion",()=>{
 const directory=mkdtempSync(join(tmpdir(),"autoss-mcp-receipt-"));
 try{
  for(const kind of["final","approval","progress"]){
   const output=join(directory,kind+".json"),bootstrap=join(directory,kind+".mjs");
   const fixture={id:randomUUID(),lease:randomUUID(),eventId:randomUUID(),kind,text:"Synthetic Poke MCP "+kind,output};
   writeFileSync(bootstrap,`import{writeFileSync}from'node:fs';
const f=${JSON.stringify(fixture)};let completed=false,checks=0;
const json=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json'}});
globalThis.fetch=async(input,options={})=>{const url=new URL(input),body=options.body?JSON.parse(options.body):{};
 if(url.pathname==='/api/studio/runner'){
  if(body.action==='connection')return json({agent:'Poke',name:'Poke',driver:'hub'});
  if(body.action==='claim')return completed?json({},401):json({agent:'Poke',job:{id:f.id,lease:f.lease,phase:'work',prompt:'Synthetic fixture',deadline:Date.now()+60000}});
  if(body.action==='settle'){
   if(body.result){writeFileSync(f.output,JSON.stringify({result:body.result,blocked:body.blocked}));completed=true;return json({state:'done'});}
   if(++checks>1)return json({},401);return json({state:'running'});
  }
 }
 if(url.pathname==='/api/studio-bridge')return json({available:true});
 if(url.pathname==='/api/agent-messages'&&!url.search)return json({agents:[{id:'Poke',health:{state:'ready'}}]});
 if(url.pathname==='/api/agent-messages'&&url.search){
  const structured={kind:f.kind,text:f.text,eventId:f.eventId,providerUser:'synthetic-poke-user'};
  return json({sessions:[{id:f.id,active:true}],messages:[{id:f.id,delivery:'received',work:'done',receipt:{agent:'Poke',requestId:f.id,providerMessageId:f.eventId,at:new Date().toISOString(),transport:'api-mcp',raw:JSON.stringify(structured),structured}}]});
 }
 throw Error('Unexpected fixture request');
};`);
   const result=spawnSync(process.execPath,["--import",pathToFileURL(bootstrap).href,resolve("../scripts/studio-runner.mjs")],{encoding:"utf8",timeout:30000,env:{...process.env,AUTOSS_STUDIO_URL:"https://studio-fixture.example.test",AUTOSS_STUDIO_RUNNER_TOKEN:"ast_"+"A".repeat(43),AUTOSS_STUDIO_RUNNER_DRIVER:"hub"}});
   assert.equal(result.error,undefined);
   assert.equal(result.status,78);
   if(kind==="progress"){assert.equal(existsSync(output),false);continue;}
   assert.ok(existsSync(output),"The runner must record the actual structured "+kind+" receipt.");
   const packet=JSON.parse(readFileSync(output,"utf8"));
   assert.equal(packet.result.text,fixture.text);assert.equal(packet.result.receiptId,fixture.eventId);
   assert.equal(packet.blocked,kind==="approval");
  }
 }finally{const owned=relative(tmpdir(),directory);assert.ok(!isAbsolute(owned)&&owned!==".."&&!owned.startsWith(".."+sep));rmSync(directory,{recursive:true,force:true});}
});

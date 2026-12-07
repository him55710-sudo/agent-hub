import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, relative, isAbsolute, sep } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";
const runner=resolve("../scripts/studio-runner.mjs"),token="ast_"+"A".repeat(43);
test("runner auth and protocol failures stop with a configuration exit code without exposing its code",()=>{
 const directory=mkdtempSync(join(tmpdir(),"autoss-runner-cli-")),bootstrap=join(directory,"fixture.mjs");
 try{
  for(const status of[401,426]){
   writeFileSync(bootstrap,`globalThis.fetch=async()=>new Response('{}',{status:${status},headers:{'content-type':'application/json'}});`);
   const result=spawnSync(process.execPath,["--import",pathToFileURL(bootstrap).href,runner],{encoding:"utf8",timeout:20000,env:{...process.env,AUTOSS_STUDIO_URL:"https://studio-fixture.example.test",AUTOSS_STUDIO_RUNNER_TOKEN:token,AUTOSS_STUDIO_RUNNER_DRIVER:"hub"}});
   assert.equal(result.error,undefined);assert.equal(result.status,78);
   assert.ok(!result.stdout.includes(token)&&!result.stderr.includes(token));
  }
 }finally{const owned=relative(tmpdir(),directory);assert.ok(!isAbsolute(owned)&&owned!==".."&&!owned.startsWith(".."+sep));rmSync(directory,{recursive:true,force:true});}
});
test("runner configuration errors are actionable and do not leak malformed URL input",()=>{
 const bad="invalid-url-sensitive-fixture";
 const result=spawnSync(process.execPath,[runner],{encoding:"utf8",timeout:20000,env:{...process.env,AUTOSS_STUDIO_URL:bad,AUTOSS_STUDIO_RUNNER_TOKEN:token}});
 assert.equal(result.status,78);assert.ok(result.stderr.includes("설정을 확인"));assert.ok(!result.stderr.includes(bad));assert.ok(!result.stderr.includes(token));
});

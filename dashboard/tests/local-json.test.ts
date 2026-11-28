import {test} from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync,writeFileSync,renameSync,unlinkSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {readLocalJson} from "../src/lib/local-json";
import {androidJobs} from "../src/lib/android-bridge";
import {browserJobs} from "../src/lib/browser-bridge";
import {writeTeamJson} from "../src/lib/team-feed";
test("cached local JSON returns independent values and immediately notices atomic replacement, deletion and invalid JSON",()=>{
 const dir=mkdtempSync(join(tmpdir(),"kirio-json-test-")),file=join(dir,"state.json");
 try{
  writeFileSync(file,JSON.stringify({nested:{value:1}}));
  const first=readLocalJson(file,{nested:{value:0}});first.nested.value=99;
  assert.equal(readLocalJson(file,{nested:{value:0}}).nested.value,1);
  writeFileSync(join(dir,"new.json"),JSON.stringify({nested:{value:2}}));renameSync(join(dir,"new.json"),file);
  assert.equal(readLocalJson(file,{nested:{value:0}}).nested.value,2);
  unlinkSync(file);assert.deepEqual(readLocalJson(file,{missing:true}),{missing:true});
  writeFileSync(file,"{invalid");assert.throws(()=>readLocalJson(file,{}),SyntaxError);
  writeFileSync(file,'{"fixed":true}');assert.deepEqual(readLocalJson(file,{}),{fixed:true});
 }finally{assert.ok(dir.startsWith(join(tmpdir(),"kirio-json-test-")));rmSync(dir,{recursive:true,force:true});}
});

test("transport readers observe a newly persisted send state and never reuse mutated or corrupt history",()=>{
 const dir=mkdtempSync(join(tmpdir(),"kirio-transport-cache-"));
 try{
  for(const [file,read] of [["android-jobs.json",androidJobs],["browser-jobs.json",browserJobs]] as const){
   const path=join(dir,file);
   writeTeamJson(dir,file,[{id:"test-request",state:"prepared",body:"original"}]);
   const first=read(dir);first[0].body="not persisted";
   assert.equal(read(dir)[0].body,"original");
   writeTeamJson(dir,file,[{id:"test-request",state:"uncertain",body:"original"}]);
   assert.equal(read(dir)[0].state,"uncertain");
   writeFileSync(path,"{incomplete");assert.throws(()=>read(dir),SyntaxError);
   writeTeamJson(dir,file,[{id:"test-request",state:"reply",body:"original"}]);
   assert.equal(read(dir)[0].state,"reply");
   unlinkSync(path);assert.deepEqual(read(dir),[]);
  }
 }finally{assert.ok(dir.startsWith(join(tmpdir(),"kirio-transport-cache-")));rmSync(dir,{recursive:true,force:true});}
});

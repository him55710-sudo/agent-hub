import {test} from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync,writeFileSync,renameSync,unlinkSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {readLocalJson} from "../src/lib/local-json";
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

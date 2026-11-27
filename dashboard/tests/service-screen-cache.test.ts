import {test} from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve,sep} from "node:path";
import {cachedServiceScreen} from "../src/lib/service-screen";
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

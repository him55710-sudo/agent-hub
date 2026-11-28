import test from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync,writeFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {appendArchiveRecords,archiveState,readArchiveRecords} from "../src/lib/notion-archive";

function setup(){
 const dir=mkdtempSync(join(tmpdir(),"hub-archive-")),pages=new Map<string,{title:string;text:string}>();let writes=0,fail=false;
 writeFileSync(join(dir,"notion-archive.json"),JSON.stringify({rootPageId:"root",pages:[],targets:{}}));
 const invoke=async<T>(name:string,args:any):Promise<T>=>{
  if(name==="notion.notion-create-pages"){const id=(pages.size+1).toString(16).padStart(32,"0");pages.set(id,{title:args.pages[0].properties.title,text:args.pages[0].content});return {pages:[{id}]} as T;}
  if(name==="notion.fetch")return {text:args.id==="root"?[...pages].map(([id,p])=>`<page url="https://notion.so/${id}">${p.title}</page>`).join("\n"):pages.get(args.id)!.text} as T;
  if(name==="notion.notion-update-page"){writes++;const page=pages.get(args.page_id)!;page.text+="\n\n"+args.content;if(fail){fail=false;throw Error("lost append response");}return {} as T;}
  throw Error("unexpected connector call");
 };
 return {dir,pages,invoke,failNext:()=>{fail=true;},writes:()=>writes,clean:()=>rmSync(dir,{recursive:true,force:true})};
}
test("bounded archive rollover preserves originals and reads only pages required by the evidence",async()=>{
 const f=setup();try{
  const rows=Array.from({length:46},(_,i)=>({key:"MARKER "+i,content:"## original\n\n"+"x".repeat(2200)+"\n\nMARKER "+i}));
  const result=await appendArchiveRecords(f.dir,rows,f.invoke);assert.ok(f.pages.size>=2);
  assert.equal(result.size,46);assert.equal(Object.keys(archiveState(f.dir)!.targets).length,46);
  for(const row of rows)assert.ok(result.get(row.key)!.text.includes(row.content));
  const before=f.writes();await appendArchiveRecords(f.dir,rows,f.invoke);assert.equal(f.writes(),before);
  const selected=await readArchiveRecords(f.dir,[rows[0].key],f.invoke);assert.equal(selected.length,1);assert.ok(selected[0].text.includes(rows[0].content));
 }finally{f.clean();}
});
test("lost append responses retry the same stored target without duplicating a real record",async()=>{
 const f=setup();try{const row={key:"MARKER original",content:"unchanged original\nMARKER original"};f.failNext();
  await assert.rejects(appendArchiveRecords(f.dir,[row],f.invoke),/lost append/);
  const target=archiveState(f.dir)!.targets[row.key];const result=await appendArchiveRecords(f.dir,[row],f.invoke);
  assert.equal(result.get(row.key)!.pageId,target);assert.equal(f.pages.size,1);assert.equal(f.writes(),1);
  assert.equal(result.get(row.key)!.text.split(row.key).length,2);
 }finally{f.clean();}
});
test("concurrent archive writers serialize capacity and preserve every target mapping",async()=>{
 const f=setup();try{await Promise.all([1,2,3].map(i=>appendArchiveRecords(f.dir,[{key:"K "+i,content:"body "+i+"\nK "+i}],f.invoke)));
  assert.equal(f.pages.size,1);assert.equal(Object.keys(archiveState(f.dir)!.targets).length,3);assert.equal(archiveState(f.dir)!.pages[0].records,3);
 }finally{f.clean();}
});
test("an uncertain page creation is recovered from the parent's real child list",async()=>{
 const f=setup();try{let lost=true;const invoke=async<T>(name:string,args:object)=>{
  const result=await f.invoke<T>(name,args);if(name==="notion.notion-create-pages"&&lost){lost=false;throw Error("lost create response");}return result;
 };
 const row={key:"MARKER recovered",content:"actual original\nMARKER recovered"};
 await assert.rejects(appendArchiveRecords(f.dir,[row],invoke),/lost create/);
 assert.equal(f.pages.size,1);assert.ok(archiveState(f.dir)!.pendingPage);
 const readback=await appendArchiveRecords(f.dir,[row],invoke);assert.equal(f.pages.size,1);assert.ok(readback.get(row.key)!.text.includes(row.content));assert.equal(archiveState(f.dir)!.pendingPage,undefined);
 }finally{f.clean();}
});

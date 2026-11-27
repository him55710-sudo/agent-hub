import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';import {join} from 'node:path';
import {assemblePokeTelegramReplies,recordPokeWebReplies,messengerEntries} from '../src/lib/messenger-replies';
import {projectMessengerReply} from '../src/lib/project-messenger';
test('Poke web receipts preserve timestamps, deduplicate and require the exact enabled bot conversation',()=>{
 const dir=mkdtempSync(join(tmpdir(),'kirio-poke-web-'));const id='12c271dd-d78a-4e8f-96b8-27e8a101d49e';
 const body=`[FROM:Poke]\nAH-DONE ${id} Poke\nrequest_id: ${id}\n실제 회신\nAH-END`;
 const url='https://web.telegram.org/k/#@interaction_poke_bot',row={id:'123',body,at:'2026-11-27T00:00:10Z'};
 try{
  writeFileSync(join(dir,'messenger-replies-Poke.json'),JSON.stringify({enabled:false,replies:[]}));recordPokeWebReplies(dir,url,[row]);assert.equal(messengerEntries(dir,'Poke').length,0);
  writeFileSync(join(dir,'messenger-replies-Poke.json'),JSON.stringify({enabled:true,replies:[]}));recordPokeWebReplies(dir,'https://web.telegram.org/k/#other',[row]);assert.equal(messengerEntries(dir,'Poke').length,0);
  recordPokeWebReplies(dir,url,[row,row]);recordPokeWebReplies(dir,url,[row]);const replies=messengerEntries(dir,'Poke');assert.equal(replies.length,1);assert.equal(replies[0].at,row.at);
  const step:any={id,role:'Poke',started:'2026-11-27T00:00:00Z',pokeReplyChannel:'notion'};assert.match(projectMessengerReply(step,replies)!.result,/실제 회신/);
  assert.equal(projectMessengerReply({...step,started:'2026-11-27T00:00:11Z'},replies),undefined);
  assert.equal(projectMessengerReply({...step,id:'22c271dd-d78a-4e8f-96b8-27e8a101d49e'},replies),undefined);
 }finally{rmSync(dir,{recursive:true,force:true});}
});

test("one actual Poke response split across Telegram bubbles keeps every line and rejects gaps",()=>{
 const id="12c271dd-d78a-4e8f-96b8-27e8a101d49e";
 const lines=["[FROM:Poke]",`AH-DONE ${id} Poke`,`request_id: ${id}`,"ARTIFACT:","VOTE: YES","검증 결과","VERIFIED:","원문을 비교했습니다.","AH-END"];
 const start="2026-11-27T00:00:00.000Z";
 const rows=lines.map((body,index)=>({id:String(728+index),body,incoming:true,at:new Date(Date.parse(start)+index*2000).toISOString()}));
 const full={id:rows.at(-1)!.id,body:lines.join("\n"),at:rows.at(-1)!.at};
 assert.deepEqual(assemblePokeTelegramReplies(rows),[full]);
 assert.deepEqual(assemblePokeTelegramReplies([{...full,incoming:true}]),[full]);
 assert.deepEqual(assemblePokeTelegramReplies(rows.filter((_,index)=>index!==4)),[]);
 assert.deepEqual(assemblePokeTelegramReplies(rows.map((row,index)=>index===4?{...row,incoming:false}:row)),[]);
 assert.deepEqual(assemblePokeTelegramReplies(rows.map((row,index)=>index===4?{...row,body:"[FROM:Other]"}:row)),[]);
 assert.deepEqual(assemblePokeTelegramReplies(rows.map((row,index)=>index===8?{...row,at:"2026-11-27T00:04:00.000Z"}:row)),[]);
 assert.deepEqual(assemblePokeTelegramReplies(rows.slice(0,-1)),[]);
 const step:any={id,role:"Poke",started:start,pokeReplyChannel:"telegram"};
 const recovered=projectMessengerReply(step,[full]);
 assert.match(recovered?.result||"",/VOTE: YES/);
 assert.equal(projectMessengerReply({...step,pokeRequestId:"ba2227c4-45d0-48e2-8148-e284d60d0cf4"},[full]),undefined);
});

import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';import {join} from 'node:path';
import {recordPokeWebReplies,messengerEntries} from '../src/lib/messenger-replies';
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

import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {cueDesktopPackets} from '../src/lib/cue-desktop';
import {parsePeerCommands,replyPacket} from '../src/lib/agent-message-bus';

test('Cue split native bubbles preserve both real delegation blocks and their code paragraphs',()=>{
 const id=randomUUID(),parts=[`AH-DONE ${id} Cue\nrequest_id: ${id}`,
  '[TO: Instinct | DELEGATE]\n17+25의 실제 답을\nTEAM-SPLIT-42 <답>\n형식으로 회신하세요.\n[END]',
  '[TO: Poke | DELEGATE]\n9×8의 실제 답을\nTEAM-SPLIT-72 <답>\n형식으로 회신하세요.\n[END]\nAH-END'];
 const rows=[{name:'확인',text:'좋아요, 맡길게요'},...parts.map(text=>({name:text.replaceAll('\n',' '),text}))];
 const packets=cueDesktopPackets(rows,id);assert.equal(packets.length,1);assert.equal(packets[0],parts.join('\n'));
 const commands=parsePeerCommands(replyPacket(packets[0],id,'Cue')!);assert.equal(commands.length,2);
 assert.deepEqual(commands.map(c=>[c.to,c.type]),[['Instinct','DELEGATE'],['Poke','DELEGATE']]);
 assert.match(commands[0].body,/TEAM-SPLIT-42 <답>/);assert.match(commands[1].body,/TEAM-SPLIT-72 <답>/);
 assert.equal(cueDesktopPackets(rows.slice(0,-1),id).length,0);
});

test('Cue fragments cannot cross another request envelope and an outgoing prompt cannot become a reply',()=>{
 const id=randomUUID(),other=randomUUID(),header=`AH-DONE ${id} Cue\nrequest_id: ${id}`;
 const row=(text:string)=>({name:text,text});
 assert.equal(cueDesktopPackets([row(header),row(`AH-DONE ${other} Cue\nrequest_id: ${other}`),row('wrong\nAH-END')],id).length,0);
 assert.equal(cueDesktopPackets([row(`request_id: ${id}\n요청 내용\n${header}\n결과를 적으세요\nAH-END`)],id).length,0);
 const valid=`[FROM:Cue]\n${header}\n실제 결과\nAH-END`;
 assert.deepEqual(cueDesktopPackets([row(valid)],id),[valid]);
});

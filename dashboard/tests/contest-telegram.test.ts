import {test} from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync,rmSync,readFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {writeTeamJson} from "../src/lib/team-feed";
import {contestNotices,initializeContestNotices,flushContestNotices} from "../src/lib/contest-telegram";
import {configureContestRoom,createTelegramPoller,telegramState} from "../src/lib/telegram-hub";
import {members,openMeeting} from "../src/lib/kirio";
import {editDesk} from "../src/lib/contest-desk";
import type {ProjectRun} from "../src/lib/project-plan";
const room={chatId:-42,topicId:5},date="2026-11-27T03:00:00Z";
function fixture(t:{after:(fn:()=>void)=>void}){
 const dir=mkdtempSync(join(tmpdir(),"contest-tg-"));t.after(()=>rmSync(dir,{recursive:true,force:true}));
 writeTeamJson(dir,"telegram-hub.json",{enabled:true,generation:"g",owner:77,username:"testbot",groups:[-42],requests:[]});
 editDesk(dir,s=>{s.enabled=true;s.next="2026-11-28T03:00:00Z";s.autoSubmit=true;});return dir;
}
function entry():ProjectRun{
 const r:ProjectRun={id:"11111111-1111-1111-1111-111111111111",project:"kirio-contest",title:"공모 A",brief:"test",context:"",mode:"connected",at:date,paused:false,stages:[],contest:{kind:"entry",key:"entry",deadline:"2027-01-01T00:00:00Z"},council:{track:"contest",state:"active",continuous:false,allowCode:false,rounds:[]}};
 openMeeting(r,"planVote");return r;
}
test("independent ballots stay sealed until closure; summaries contain all six real votes",t=>{
 const dir=fixture(t),r=entry(),round=r.council!.rounds[0];
 for(const s of r.stages){s.status="done";s.result="VOTE: YES\nVERIFIED: private ballot";}
 writeTeamJson(dir,"projects.json",[r]);assert.ok(!contestNotices(dir).some(n=>n.text.includes("YES")));
 round.closed=date;round.locked=true;round.outcome="6인 찬성";writeTeamJson(dir,"projects.json",[r]);
 const notice=contestNotices(dir).find(n=>n.key==="round/"+round.id)!;
 for(const role of members)assert.ok(notice.text.includes(role+" · YES"));assert.equal(notice.decision,false);
});
test("binding skips old milestones; progress is silent, decisions alert, restart never resends uncertain delivery",async t=>{
 const dir=fixture(t),r=entry();writeTeamJson(dir,"projects.json",[r]);initializeContestNotices(dir,room,"g");
 const sent:any[]=[];const send=async(p:object)=>{sent.push(p);};
 await flushContestNotices(dir,room,"g",send,()=>true,10000);assert.equal(sent.length,1);assert.equal(sent[0].disable_notification,true);assert.equal(sent[0].message_thread_id,5);
 r.council!.state="hold";r.council!.rounds[0].closed=date;r.council!.reason="참가자 소속 정보가 필요합니다.";writeTeamJson(dir,"projects.json",[r]);
 await flushContestNotices(dir,room,"g",send,()=>true,12000);assert.equal(sent.length,2);assert.equal(sent[1].disable_notification,false);assert.match(sent[1].text,/contest_answer 11111111/);
 await flushContestNotices(dir,room,"g",send,()=>true,14000);assert.equal(sent.length,3);assert.equal(sent[2].disable_notification,true);
 r.council!.reason="새로운 확인 질문";writeTeamJson(dir,"projects.json",[r]);
 await assert.rejects(flushContestNotices(dir,room,"g",async()=>{throw Error("ambiguous timeout");},()=>true,16000));
 await flushContestNotices(dir,room,"g",send,()=>true,18000);assert.equal(sent.length,3);
 assert.ok(Object.values(JSON.parse(readFileSync(join(dir,"contest-telegram.json"),"utf8")).deliveries).includes("uncertain"));
});
test("only bound owner group and its configured topic may control contest work",async t=>{
 const dir=fixture(t),r=entry();writeTeamJson(dir,"projects.json",[r]);
 assert.throws(()=>configureContestRoom(dir,{chatId:-99}));configureContestRoom(dir,room);
 const msg=(id:number,from:number,topic:number,chat=-42)=>({update_id:id,message:{message_id:id,from:{id:from},chat:{id:chat,type:"supergroup"},message_thread_id:topic,text:"/contest_pause@testbot 11111111"}});
 const controls:any[]=[];let updates=[msg(1,999,5),msg(2,77,6),msg(3,77,5,-99),msg(4,77,5)];
 const poll=createTelegramPoller(dir,()=>assert.fail(),{token:async()=>"fake",call:async(_k,method)=>method==="getUpdates"?updates:{}},(id,action)=>{controls.push({id,action});});
 await poll();assert.deepEqual(controls,[{id:r.id,action:"pause"}]);updates=[];await poll();assert.equal(controls.length,1);
 assert.deepEqual(telegramState(dir).contestRoom,room);
});
test("a replacement destination cannot be overwritten by an in-flight notification",async t=>{
 const dir=fixture(t);initializeContestNotices(dir,room,"g");
 await flushContestNotices(dir,room,"g",async()=>initializeContestNotices(dir,{chatId:-43},"h"),()=>true,10000);
 const ledger=JSON.parse(readFileSync(join(dir,"contest-telegram.json"),"utf8"));assert.equal(ledger.binding,JSON.stringify(["h",-43,0]));assert.ok(ledger.welcome);
});

test("technical timeouts stay silent while an owner answer reopens an expired real-question round",async t=>{
 const dir=fixture(t),r=entry();r.council!.state="hold";r.council!.reason="회차 시간 만료 · 미응답과 연결 실패를 보존했습니다.";
 writeTeamJson(dir,"projects.json",[r]);assert.equal(contestNotices(dir).find(n=>n.key.startsWith("decision/"))?.decision,false);
 r.stages[0].status="attention";r.stages[0].nativeReply="AUTOSS-ASK | 1 | contest | 참가 지역을 알려 주세요.";writeTeamJson(dir,"projects.json",[r]);
 assert.equal(contestNotices(dir).find(n=>n.key.startsWith("decision/"))?.decision,true);
 configureContestRoom(dir,room);const actions:string[]=[];
 const poll=createTelegramPoller(dir,()=>assert.fail(),{token:async()=>"fake",call:async(_k,m)=>m==="getUpdates"?[{update_id:1,message:{message_id:1,from:{id:77},chat:{id:-42,type:"supergroup"},message_thread_id:5,text:"/contest_answer 11111111 한국입니다."}}]:{}},(_id,action)=>{actions.push(action);});
 await poll();assert.deepEqual(actions,["extend","clarify"]);
});

import {readFileSync} from "node:fs";
import {join} from "node:path";
import {protectKey} from "../../dashboard/src/lib/poke-key.ts";
// Run with the dashboard TypeScript test loader; the token stays in process memory.
const root=join(process.env.LOCALAPPDATA,"Agent Hub");
const saved=JSON.parse(readFileSync(join(root,"connections","telegram-hub-key.json"),"utf8"));
const key=await protectKey(saved.protectedKey,"Unprotect","Telegram");
const commands=[
 ["team","6인 팀 협업"],["cue","Cue 조율"],["pickle","Pickle 검수"],["vooy","Vooy 근거 검증"],
 ["dot","Dot 제작"],["instinct","Instinct 탐색"],["poke","Poke 전달"],
 ["status","진행 상태"],["stop","현재 요청 일시정지"],["resume","중지한 요청 이어가기"],
 ["bindgroup","이 그룹방 연결 (소유자 전용)"],["help","사용법"]
].map(([command,description])=>({command,description}));
const response=await fetch("https://api.telegram.org/bot"+key+"/setMyCommands",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({commands}),signal:AbortSignal.timeout(15000)});
const result=await response.json();
if(!response.ok||!result.ok)throw Error("Telegram command registration failed: "+response.status);
console.log("Registered "+commands.length+" Telegram commands.");

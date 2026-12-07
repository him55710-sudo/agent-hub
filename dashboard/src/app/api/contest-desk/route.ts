import { getConfig } from "@/lib/env";
import { approveSubmission,editDesk,readDesk,nextNoon,requestDailyScan } from "@/lib/contest-desk";
import {configureContestRoom,telegramState} from "@/lib/telegram-hub";
import {startProjectEngine} from "@/lib/project-engine";
import { jsonError } from "@/lib/http";
export const dynamic="force-dynamic";
export function GET(){
  const dir=getConfig().localDir;
  return dir?Response.json(readDesk(dir)):jsonError("local","Windows Hub에서 확인하세요.",404);
}
export async function POST(req:Request){
  const dir=getConfig().localDir;
  if(!dir||req.headers.get("origin")!=="http://127.0.0.1:"+(process.env.AGENT_HUB_LOCAL_PORT||"39217"))return jsonError("origin","로컬 Hub 화면에서 실행하세요.",403);
  const v=await req.json().catch(()=>null);
  try{
    if(v?.action==="configure"&&typeof v.autoSubmit==="boolean"){
      const tg=telegramState(dir);
      if(!tg.enabled||!tg.owner||!Number.isSafeInteger(v.chatId)||!tg.groups?.includes(v.chatId)||
        (v.topicId!==undefined&&(!Number.isSafeInteger(v.topicId)||v.topicId<=0)))throw Error("연결된 Telegram 그룹을 선택하세요.");
      const state=editDesk(dir,s=>{s.enabled=true;s.autoSubmit=v.autoSubmit;if(v.autoSubmit)s.authorizedAt??=new Date().toISOString();});
      configureContestRoom(dir,{chatId:v.chatId,...(v.topicId?{topicId:v.topicId}:{})});
      startProjectEngine(dir);return Response.json(state);
    }
    if(v?.action==="daily"){
      const state=requestDailyScan(dir);startProjectEngine(dir);return Response.json(state);
    }
    if(v?.action==="schedule"&&typeof v.enabled==="boolean")return Response.json(editDesk(dir,s=>{
      if(v.enabled&&!s.enabled)s.next=nextNoon(new Date());s.enabled=v.enabled;
    }));
    if(v?.action==="approve"&&typeof v.id==="string")return Response.json(approveSubmission(dir,v.id));
    return jsonError("action","작업을 선택하세요.",400);
  }catch(e){return jsonError("contest",(e as Error).message,409);}
}


import {getConfig} from "@/lib/env";
import {configureTelegram,setTelegramEnabled,telegramState} from "@/lib/telegram-hub";
import {startProjectEngine} from "@/lib/project-engine";
import {jsonError} from "@/lib/http";
export const dynamic="force-dynamic";
export function GET(){
  const dir=getConfig().localDir;if(!dir)return jsonError("local","이 PC에서 연결하세요.",404);
  startProjectEngine(dir);return Response.json(telegramState(dir));
}
export async function POST(req:Request){
  const dir=getConfig().localDir;
  if(!dir||req.headers.get("origin")!=="http://127.0.0.1:"+(process.env.AGENT_HUB_LOCAL_PORT||"39217"))return jsonError("origin","Hub 화면에서 연결하세요.",403);
  const v=await req.json().catch(()=>null);
  try{
    const state=v?.action==="configure"&&typeof v.token==="string"?await configureTelegram(dir,v.token.trim()):
      v?.action==="configure-managed"?await configureTelegram(dir):
      v?.action==="toggle"&&typeof v.enabled==="boolean"?setTelegramEnabled(dir,v.enabled):undefined;
    if(!state)return jsonError("input","연결 정보를 확인하세요.",400);
    startProjectEngine(dir);return Response.json(state);
  }catch(e){return jsonError("telegram",(e as Error).message,409);}
}


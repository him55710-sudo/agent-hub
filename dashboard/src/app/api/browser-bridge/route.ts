import {NextResponse} from "next/server";
import {getConfig} from "@/lib/env";
import {browserStatus,startBrowserBridge,pairBrowser,configureBrowser} from "@/lib/browser-bridge";
import {jsonError} from "@/lib/http";
import {startEgoBridge,connectEgo} from "@/lib/ego-bridge";
export const dynamic="force-dynamic";
export function GET(){const dir=getConfig().localDir;if(!dir)return jsonError("local","이 PC의 Hub에서 연결하세요.",404);startBrowserBridge(dir);startEgoBridge(dir);return NextResponse.json(browserStatus(dir),{headers:{"Cache-Control":"no-store"}});}
export async function POST(request:Request){const dir=getConfig().localDir;if(!dir||request.headers.get("origin")!==`http://127.0.0.1:${process.env.AGENT_HUB_LOCAL_PORT||39217}`)return jsonError("origin","Hub 화면에서 연결하세요.",403);const input=await request.json().catch(()=>null);try{startBrowserBridge(dir);if(input?.action==="ego")return NextResponse.json(await connectEgo(dir,input.spaceId||browserStatus(dir).egoSpaceId));if(input?.action==="pair")return NextResponse.json(pairBrowser(dir));if(["pause","resume","disconnect"].includes(input?.action)){configureBrowser(dir,input.action);return NextResponse.json({ok:true});}return jsonError("action","연결 동작을 확인하세요.",400);}catch(error){return jsonError("bridge",(error as Error).message,409);}}

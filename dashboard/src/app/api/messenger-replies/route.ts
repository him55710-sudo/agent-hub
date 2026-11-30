import { NextResponse } from "next/server";
import { getConfig } from "@/lib/env";
import { jsonError } from "@/lib/http";
import { configureMessenger, isMessengerRole, messengerState, startMessengerSync, type MessengerRole } from "@/lib/messenger-replies";
import { sealed } from "@/lib/kirio";
import { readRuns } from "@/lib/project-store";

export const dynamic = "force-dynamic";
function visibleState(dir: string, role: MessengerRole) {
  const state = messengerState(dir, role);
  if (role !== "Poke" || !state.recent.length) return state;
  const privateRequests = readRuns(dir).flatMap(run => run.stages
    .filter(step => step.role === role && step.pokeReplyChannel === "telegram" && sealed(run, step))
    .map(step => step.pokeRequestId || step.id));
  return {...state,recent:state.recent.filter(reply => !privateRequests.some(id => reply.body.includes(id)))};
}
export function GET(req: Request) {
  const dir = getConfig().localDir;
  const role = new URL(req.url).searchParams.get("role");
  if (!dir || !isMessengerRole(role)) return jsonError("role", "로컬 메신저를 선택하세요.", 404);
  startMessengerSync(dir);
  return NextResponse.json(visibleState(dir,role), {headers: {"Cache-Control": "no-store"}});
}
export async function POST(req: Request) {
  const dir = getConfig().localDir;
  if (!dir || req.headers.get("origin") !== "http://127.0.0.1:" + (process.env.AGENT_HUB_LOCAL_PORT ?? "39217"))
    return jsonError("origin", "이 PC의 autoss에서 설정하세요.", 403);
  const input = await req.json().catch(() => null);
  if (!isMessengerRole(input?.role) || typeof input.enabled !== "boolean") return jsonError("input", "수집 설정을 확인하세요.", 400);
  configureMessenger(dir,input.role,input.enabled);
  return NextResponse.json(visibleState(dir,input.role));
}

import { NextResponse } from "next/server";
import { getConfig } from "@/lib/env";
import { jsonError } from "@/lib/http";
import { configureMessenger, isMessengerRole, messengerState, startMessengerSync } from "@/lib/messenger-replies";

export const dynamic = "force-dynamic";
export function GET(req: Request) {
  const dir = getConfig().localDir;
  const role = new URL(req.url).searchParams.get("role");
  if (!dir || !isMessengerRole(role)) return jsonError("role", "로컬 메신저를 선택하세요.", 404);
  startMessengerSync(dir);
  return NextResponse.json(messengerState(dir,role), {headers: {"Cache-Control": "no-store"}});
}
export async function POST(req: Request) {
  const dir = getConfig().localDir;
  if (!dir || req.headers.get("origin") !== "http://127.0.0.1:" + (process.env.AGENT_HUB_LOCAL_PORT ?? "39217"))
    return jsonError("origin", "이 PC의 autoss에서 설정하세요.", 403);
  const input = await req.json().catch(() => null);
  if (!isMessengerRole(input?.role) || typeof input.enabled !== "boolean") return jsonError("input", "수집 설정을 확인하세요.", 400);
  configureMessenger(dir,input.role,input.enabled);
  return NextResponse.json(messengerState(dir,input.role));
}

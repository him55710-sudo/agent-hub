import { getConfig } from "@/lib/env";
import {
  captureServiceScreen,
  cachedServiceScreen,
  controlServiceScreen,
} from "@/lib/service-screen";
import { screenPointer } from "@/lib/screen-pointer";
import { jsonError } from "@/lib/http";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export async function GET(req: Request) {
  const dir = getConfig().localDir;
  if (!dir) return jsonError("local", "이 PC의 Hub에서 확인하세요.", 404);
  const url = new URL(req.url),
    role = url.searchParams.get("role") || "";
  let frame = cachedServiceScreen(dir, role), fresh=false,
    issue = "";
  try {
    if (url.searchParams.get("refresh") === "1") {
      frame = await captureServiceScreen(dir, role);
      fresh=true;
    }
  } catch (error) {
    issue = (error as Error).message;
  }
  if (!frame)
    return jsonError("screen", issue || "실제 화면 보기를 시작하세요.", 409);
  const headers = {
    "Cache-Control": "no-store",
    "X-Agent-Hub-Captured-At": frame.at,
    "X-Agent-Hub-Source": encodeURIComponent(frame.source),
    ...(fresh && frame.inputId ? { "X-Agent-Hub-Screen-Input": frame.inputId } : {}),
    ...(issue ? { "X-Agent-Hub-Stale": encodeURIComponent(issue) } : {}),
  };
  if (url.searchParams.get("after") === frame.at)
    return new Response(null, { status: 204, headers });
  return new Response(new Uint8Array(frame.image), {
    headers: { ...headers, "Content-Type": "image/png" },
  });
}
export async function POST(req: Request) {
  const dir = getConfig().localDir;
  if (!dir) return jsonError("local", "이 PC의 Hub에서 확인하세요.", 404);
  if (
    req.headers.get("origin") !==
    "http://127.0.0.1:" + (process.env.AGENT_HUB_LOCAL_PORT || "39217")
  )
    return jsonError("origin", "Hub 화면에서 실행하세요.", 403);
  const body = await req.json().catch(() => null);
  try {
    if(body?.action==="pointer") {
      const pointer=screenPointer(body.pointer);
      if(!pointer || typeof body.id!=="string" || !/^[a-f0-9-]{36}$/.test(body.id) || typeof body.role!=="string")
        return jsonError("screen","유효한 화면 입력이 필요합니다.",400);
      await controlServiceScreen(dir,body.role,body.id,pointer);
      return Response.json({ok:true});
    }
    await captureServiceScreen(dir, body?.role, true);
    return Response.json({ ok: true });
  } catch (error) {
    return jsonError("screen", (error as Error).message, 409);
  }
}

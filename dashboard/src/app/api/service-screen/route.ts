import { getConfig } from "@/lib/env";
import {
  captureServiceScreen,
  cachedServiceScreen,
} from "@/lib/service-screen";
import { jsonError } from "@/lib/http";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export async function GET(req: Request) {
  const dir = getConfig().localDir;
  if (!dir) return jsonError("local", "이 PC의 Hub에서 확인하세요.", 404);
  const url = new URL(req.url),
    role = url.searchParams.get("role") || "";
  let frame = cachedServiceScreen(dir, role),
    issue = "";
  try {
    if (url.searchParams.get("refresh") === "1")
      frame = await captureServiceScreen(dir, role);
  } catch (error) {
    issue = (error as Error).message;
  }
  if (!frame)
    return jsonError("screen", issue || "실제 화면 보기를 시작하세요.", 409);
  return new Response(new Uint8Array(frame.image), {
    headers: {
      "Content-Type": "image/png",
      "Cache-Control": "no-store",
      "X-Agent-Hub-Captured-At": frame.at,
      "X-Agent-Hub-Source": encodeURIComponent(frame.source),
      ...(issue ? { "X-Agent-Hub-Stale": encodeURIComponent(issue) } : {}),
    },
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
    await captureServiceScreen(dir, body?.role, true);
    return Response.json({ ok: true });
  } catch (error) {
    return jsonError("screen", (error as Error).message, 409);
  }
}

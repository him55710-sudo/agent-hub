import { getConfig } from "@/lib/env";
import { setStudioBusLease } from "@/lib/agent-message-bus";
import { jsonError } from "@/lib/http";

function localBridge(request: Request) {
  const local = `127.0.0.1:${process.env.AGENT_HUB_LOCAL_PORT || 39217}`;
  return request.headers.get("host") === local && request.headers.get("origin") === `http://${local}`;
}

export function GET(request: Request) {
  if (!getConfig().localDir || !localBridge(request))
    return jsonError("origin", "Studio 실행기의 로컬 Hub에서 실행하세요.", 403);
  return Response.json({ available: true }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  const dir = getConfig().localDir;
  if (!dir || !localBridge(request))
    return jsonError("origin", "Studio 실행기의 로컬 Hub에서 실행하세요.", 403);
  const body = await request.json().catch(() => null);
  try {
    setStudioBusLease(dir, body?.id, body?.lease, body?.until);
    return Response.json({ ok: true });
  } catch (error) {
    return jsonError("studio-lease", error instanceof Error ? error.message : "Studio 실행 권한을 확인하세요.", 409);
  }
}

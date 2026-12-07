import { getConfig } from "@/lib/env";
import { connectRemoteCode, remoteLinkStatus, startRemoteWorker } from "@/lib/remote-worker";
export const dynamic = "force-dynamic";
export function GET() {
  const dir = getConfig().localDir;
  if (!dir) return new Response(null, { status: 404 });
  startRemoteWorker(dir);
  return Response.json(remoteLinkStatus(dir), { headers: { "Cache-Control": "no-store" } });
}
export async function POST(request: Request) {
  const dir = getConfig().localDir;
  if (!dir || request.headers.get("origin") !== "http://127.0.0.1:" + (process.env.AGENT_HUB_LOCAL_PORT || "39217"))
    return new Response(null, { status: 403 });
  try { return Response.json(await connectRemoteCode(dir, await request.json())); }
  catch { return Response.json({ error: "PC 연결 정보를 확인하세요." }, { status: 400 }); }
}

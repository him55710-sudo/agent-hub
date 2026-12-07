import { getConfig } from "@/lib/env";
import { jsonError } from "@/lib/http";
import { serviceSetup } from "@/lib/service-setup";
import { agentTransports } from "@/lib/agent-transports";
import { readTeamSelection, saveTeamSelection } from "@/lib/team-setup";

export const dynamic = "force-dynamic";

export function GET() {
  const dir = getConfig().localDir;
  if (!dir) return jsonError("local", "실행할 Hub를 연결해 주세요.", 404);
  try {
    return Response.json({ roles: readTeamSelection(dir), agents: serviceSetup(dir), transports: agentTransports(dir) },
      { headers: { "Cache-Control": "no-store" } });
  } catch { return jsonError("setup", "팀 연결 상태를 읽지 못했습니다.", 503); }
}

export async function POST(request: Request) {
  const dir = getConfig().localDir;
  const origin = "http://127.0.0.1:" + (process.env.AGENT_HUB_LOCAL_PORT || "39217");
  if (!dir || request.headers.get("origin") !== origin)
    return jsonError("origin", "Hub 화면에서 팀을 선택해 주세요.", 403);
  const body = await request.json().catch(() => null);
  try { return Response.json({ roles: saveTeamSelection(dir, body?.roles) }); }
  catch { return jsonError("roles", "함께 일할 에이전트를 한 명 이상 선택하세요.", 400); }
}

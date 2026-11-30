import { getConfig } from "@/lib/env";
import { activitySnapshot } from "@/lib/agent-activity";
import { jsonError } from "@/lib/http";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export function GET(request: Request) {
  const dir = getConfig().localDir;
  if (!dir) return jsonError("local", "이 PC의 Hub에서 확인하세요.", 404);
  try {
    const state = activitySnapshot(dir);
    const project=new URL(request.url).searchParams.get("project");
    if(project)return Response.json({at:state.at,records:state.records.filter(row=>row.project===project)},
      {headers:{"Cache-Control":"no-store"}});
    return Response.json(state, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return jsonError("activity", (error as Error).message, 409);
  }
}

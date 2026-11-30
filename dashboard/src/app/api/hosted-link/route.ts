import { getConfig } from "@/lib/env";
import { changeHostedLink, hostedLinkStatus } from "@/lib/hosted-link";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

export function GET() {
  const dir = getConfig().localDir;
  return dir ? Response.json(hostedLinkStatus(dir), { headers: { "Cache-Control": "no-store" } }) : new Response(null, { status: 404 });
}

export async function POST(request: Request) {
  const dir = getConfig().localDir;
  if (!dir || request.headers.get("origin") !== `http://127.0.0.1:${process.env.AGENT_HUB_LOCAL_PORT || "39217"}`)
    return new Response(null, { status: 403 });
  try { return Response.json(changeHostedLink(dir, await request.json())); }
  catch (error) { return jsonError("hosted_link", (error as Error).message, 400); }
}

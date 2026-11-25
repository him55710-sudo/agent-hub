import { NextResponse } from "next/server";
import { getConfig } from "@/lib/env";
import { authorizeTeamNotion } from "@/lib/team-notion";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const { localDir } = getConfig();
  if (!localDir) return new NextResponse(null, { status: 404 });
  const incoming = new URL(request.url);
  const code = incoming.searchParams.get("code");
  const state = incoming.searchParams.get("state");
  const redirect = new URL(`/team`, `http://127.0.0.1:${process.env.AGENT_HUB_LOCAL_PORT ?? "39217"}`);
  try {
    if (!code || !state) throw new Error("Missing authorization response");
    await authorizeTeamNotion(localDir, code, state);
    redirect.searchParams.set("notion", "connected");
  } catch {
    redirect.searchParams.set("notion", "retry");
  }
  return NextResponse.redirect(redirect, { headers: { "Referrer-Policy": "no-referrer", "Cache-Control": "no-store" } });
}

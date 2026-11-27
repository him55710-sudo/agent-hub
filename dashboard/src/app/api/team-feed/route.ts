import { NextResponse } from "next/server";
import { getConfig } from "@/lib/env";
import { jsonError } from "@/lib/http";
import { readPokeSignal } from "@/lib/provider-status";
import { pokeReady } from "@/lib/poke";
import { readDotChatUrl, readTeamFeed, readInstinctUrl, saveInstinctContact, instinctUrl } from "@/lib/team-feed";
import { connectTeamNotion, syncTeamNotion, teamNotionStatus } from "@/lib/team-notion";
import { sealedMail } from "@/lib/team-inbox";

export const dynamic = "force-dynamic";

function teamFeedResponse(localDir: string) {
  const feed = readTeamFeed(localDir);
  const privateMail = sealedMail(localDir);
  return NextResponse.json({
    ok: true,
    feed: { ...feed, mail: feed.mail.filter(mail => !privateMail.hidden(mail)) },
    notion: teamNotionStatus(localDir),
    dotChatUrl: readDotChatUrl(localDir),
    instinctChatUrl: readInstinctUrl(localDir),
    pokeConfigured: pokeReady(),
    pokeSignal: readPokeSignal(localDir),
  });
}

export function GET() {
  const { localDir } = getConfig();
  if (!localDir) return jsonError("local_only", "Windows에서 Agent Hub를 열어 주세요.", 404);
  void syncTeamNotion(localDir);
  return teamFeedResponse(localDir);
}

export async function POST(request: Request) {
  const { localDir } = getConfig();
  if (!localDir) return jsonError("local_only", "Windows에서 Agent Hub를 열어 주세요.", 404);
  const data = await request.json().catch(() => null) as { action?: unknown; number?: unknown } | null;
  try {
    if (data?.action === "instinct-contact") {
      if (request.headers.get("origin") !== "http://127.0.0.1:"+(process.env.AGENT_HUB_LOCAL_PORT ?? "39217")) return jsonError("origin","Windows 허브에서 저장하세요.",403);
      const url=instinctUrl(data.number);
      if(!url || typeof data.number !== "string") return jsonError("number","국가번호를 포함한 비즈니스 번호를 입력하세요.",400);
      saveInstinctContact(localDir,data.number.trim());
      return NextResponse.json({url});
    }
    if (data?.action === "connect") return NextResponse.json({ ok: true, authorizationUrl: await connectTeamNotion(localDir) });
    if (data?.action === "refresh") {
      await syncTeamNotion(localDir, true);
      return teamFeedResponse(localDir);
    }
    return jsonError("invalid_action", "연결 또는 동기화를 선택하세요.", 400);
  } catch {
    return jsonError("notion_connect_failed", "Notion 연결을 시작하지 못했습니다.", 502);
  }
}

import { NextResponse } from "next/server";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { getConfig } from "@/lib/env";
import { jsonError } from "@/lib/http";
import { protectKey } from "@/lib/poke-key";
import { writeTeamJson } from "@/lib/team-feed";
export const dynamic = "force-dynamic";
type Media = {
  id: string;
  caption?: string;
  permalink?: string;
  timestamp?: string;
};
type Feed = { at: string; username: string; posts: Media[] };
const file = "instagram.json";
function read(dir: string) {
  const p = join(dir, "instagram-media.json");
  return existsSync(p) ? (JSON.parse(readFileSync(p, "utf8")) as Feed) : null;
}
function saved(dir: string) {
  return join(dirname(dir), "connections", file);
}
async function graph<T>(
  path: string,
  fields: string,
  token: string,
): Promise<T> {
  const url = new URL("https://graph.instagram.com/v27.0/" + path);
  url.searchParams.set("fields", fields);
  if (path.endsWith("/media")) url.searchParams.set("limit", "25");
  const res = await fetch(url, {
    headers: { Authorization: "Bearer " + token },
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok)
    throw new Error(
      res.status === 429
        ? "Meta 요청 한도에 도달했습니다. 잠시 후 갱신하세요."
        : "Meta에서 계정과 미디어 조회를 허용하지 않았습니다. 계정 ID·권한·토큰 만료를 확인하세요.",
    );
  return res.json();
}
export function GET() {
  const dir = getConfig().localDir;
  if (!dir) return jsonError("local", "Windows 전용", 404);
  return NextResponse.json({
    configured:
      existsSync(saved(dir)) ||
      !!(process.env.INSTAGRAM_USER_ID && process.env.INSTAGRAM_ACCESS_TOKEN),
    feed: read(dir),
  });
}
export async function POST(req: Request) {
  const dir = getConfig().localDir;
  if (!dir) return jsonError("local", "Windows 전용", 404);
  if (
    req.headers.get("origin") !==
    "http://127.0.0.1:" + (process.env.AGENT_HUB_LOCAL_PORT ?? "39217")
  )
    return jsonError("origin", "이 PC의 Agent Hub에서 사용하세요.", 403);
  const v = await req.json().catch(() => null);
  try {
    if (v?.action !== "connect" && v?.action !== "refresh")
      return jsonError("action", "연결 또는 새로고침을 선택하세요.", 400);
    let id = process.env.INSTAGRAM_USER_ID,
      token = process.env.INSTAGRAM_ACCESS_TOKEN;
    if (v.action === "connect") {
      id = v.account;
      token = v.token;
    } else if (existsSync(saved(dir))) {
      const conf = JSON.parse(readFileSync(saved(dir), "utf8"));
      id = conf.account;
      token = await protectKey(conf.protectedKey, "Unprotect", "Instagram");
    }
    if (
      typeof id !== "string" ||
      !/^\d{5,30}$/.test(id) ||
      typeof token !== "string" ||
      !/^[!-~]{12,4096}$/.test(token)
    )
      return jsonError(
        "connection",
        "Instagram 프로 계정 ID와 Instagram Login용 액세스 토큰이 필요합니다.",
        400,
      );
    const profile = await graph<{ username: string }>(id, "username", token);
    const media = await graph<{ data: Media[] }>(
      id + "/media",
      "id,caption,permalink,timestamp",
      token,
    );
    if (!profile.username || !Array.isArray(media.data))
      throw new Error("Meta 응답을 확인하지 못했습니다.");
    const feed: Feed = {
      at: new Date().toISOString(),
      username: profile.username,
      posts: media.data.map((m) => ({
        id: m.id,
        caption: m.caption,
        permalink:
          m.permalink &&
          /^https:\/\/(?:www\.)?instagram\.com\//i.test(m.permalink)
            ? m.permalink
            : undefined,
        timestamp: m.timestamp,
      })),
    };
    if (v.action === "connect")
      writeTeamJson(dirname(saved(dir)), file, {
        account: id,
        protectedKey: await protectKey(token, "Protect", "Instagram"),
      });
    writeTeamJson(dir, "instagram-media.json", feed);
    return NextResponse.json({ configured: true, feed });
  } catch (e) {
    return jsonError(
      "instagram",
      e instanceof Error && /^(Meta|Windows)/.test(e.message)
        ? e.message
        : "Instagram 연결을 확인할 수 없습니다. 마지막으로 읽은 기록은 유지됩니다.",
      502,
    );
  }
}

import { NextResponse } from "next/server";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { getConfig } from "@/lib/env";
import { jsonError } from "@/lib/http";
import { writeTeamJson } from "@/lib/team-feed";
import { AGENTS } from "@/lib/agents";
import { androidRecords } from "@/lib/bluestacks";
import { isMessengerRole, messengerEntries } from "@/lib/messenger-replies";
export const dynamic = "force-dynamic";
type Entry = {
  id: string;
  role: string;
  title: string;
  body: string;
  at: string;
};
const filename = "conversation-imports.json";
function read(dir: string): Entry[] {
  try {
    return JSON.parse(readFileSync(join(dir, filename), "utf8"));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw e;
  }
}
export function GET(req: Request) {
  const dir = getConfig().localDir;
  if (!dir) return jsonError("local", "Windows 전용", 404);
  const role = new URL(req.url).searchParams.get("role");
  return NextResponse.json({
    entries: [...(isMessengerRole(role) ? messengerEntries(dir, role) : []), ...read(dir), ...androidRecords(dir).map(row => ({
      id: row.id, title: row.title + " · BlueStacks", body: row.body, role: row.role, at: row.at,
    }))]
      .filter((e) => e.role === role)
      .sort((a,b) => b.at.localeCompare(a.at)),
  });
}
export async function POST(req: Request) {
  const dir = getConfig().localDir;
  if (!dir) return jsonError("local", "Windows 전용", 404);
  if (
    req.headers.get("origin") !==
    "http://127.0.0.1:" + (process.env.AGENT_HUB_LOCAL_PORT ?? "39217")
  )
    return jsonError("origin", "Hub에서 사용해 주세요.", 403);
  const data = await req.json().catch(() => null);
  if (
    !AGENTS.some((a) => a.key === data?.role) ||
    typeof data?.body !== "string" ||
    !data.body.trim() ||
    data.body.length > 200000
  )
    return jsonError(
      "size",
      "최대 20만 자까지 대화 본문을 입력할 수 있습니다.",
      400,
    );
  const body = data.body.trim(),
    id = createHash("sha256")
      .update(data.role + "\n" + body)
      .digest("hex");
  const all = read(dir);
  if (!all.some((e) => e.id === id)) {
    all.push({
      role: data.role,
      id,
      title: String(data.title || "가져온 대화")
        .trim()
        .slice(0, 120),
      body,
      at: new Date().toISOString(),
    });
    writeTeamJson(dir, filename, all);
  }
  return NextResponse.json({ id });
}

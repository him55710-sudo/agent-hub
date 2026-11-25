import { NextResponse } from "next/server";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { getConfig } from "@/lib/env";
import { participants } from "@/lib/discussion";
import { writeTeamJson } from "@/lib/team-feed";
import { jsonError } from "@/lib/http";
export const dynamic = "force-dynamic";
type Entry = { role: string; limited: boolean; at: string };
const name = "agent-availability.json";
function read(dir: string): Entry[] {
  try {
    return JSON.parse(readFileSync(join(dir, name), "utf8"));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw e;
  }
}
function latest(entries: Entry[]) {
  return Object.fromEntries(entries.map((e) => [e.role, e]));
}
export function GET() {
  const dir = getConfig().localDir;
  if (!dir) return jsonError("local", "Windows 허브에서 열어 주세요.", 404);
  return NextResponse.json({ agents: latest(read(dir)) });
}
export async function POST(req: Request) {
  const dir = getConfig().localDir;
  if (
    !dir ||
    req.headers.get("origin") !==
      "http://127.0.0.1:" + (process.env.AGENT_HUB_LOCAL_PORT || "39217")
  )
    return jsonError("origin", "Windows 허브에서 변경하세요.", 403);
  const body = await req.json().catch(() => null);
  if (!participants.includes(body?.role) || typeof body?.limited !== "boolean")
    return jsonError("role", "대상 에이전트를 확인하세요.", 400);
  const entries = read(dir);
  if (latest(entries)[body.role]?.limited !== body.limited) {
    entries.push({
      role: body.role,
      limited: body.limited,
      at: new Date().toISOString(),
    });
    writeTeamJson(dir, name, entries);
  }
  return NextResponse.json({ agents: latest(entries) });
}

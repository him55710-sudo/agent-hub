import { NextResponse } from "next/server";
import { getConfig } from "@/lib/env";
import { liveHub } from "@/lib/live-hub";
import { AGENTS } from "@/lib/agents";
import { jsonError } from "@/lib/http";
import type { ActiveRole } from "@/lib/operating-guide";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export function GET() {
  const dir = getConfig().localDir;
  if (!dir) return jsonError("local", "이 PC의 허브에서 열어주세요.", 404);
  return NextResponse.json(liveHub(dir).snapshot());
}
export async function POST(request: Request) {
  const dir = getConfig().localDir;
  if (!dir) return jsonError("local", "이 PC의 허브에서 열어주세요.", 404);
  if (
    request.headers.get("origin") !==
    `http://127.0.0.1:${process.env.AGENT_HUB_LOCAL_PORT ?? "39217"}`
  )
    return jsonError("origin", "허브 화면에서 사용하세요.", 403);
  const v = await request.json().catch(() => null);
  try {
    if (!v || typeof v.id !== "string" || !/^[a-f0-9-]{36}$/i.test(v.id))
      return jsonError("id", "요청 식별자를 확인하세요.", 400);
    const hub = liveHub(dir);
    if (v.action === "create") {
      if (
        typeof v.title !== "string" ||
        !v.title.trim() ||
        v.title.length > 100 ||
        (v.workspace !== undefined && typeof v.workspace !== "string")
      )
        return jsonError(
          "title",
          "프로젝트 이름과 작업 폴더를 확인하세요.",
          400,
        );
      return NextResponse.json({
        room: hub.create(v.id, v.title.trim(), v.workspace),
      });
    }
    if (v.action === "message") {
      if (
        typeof v.room !== "string" ||
        typeof v.body !== "string" ||
        !v.body.trim() ||
        v.body.length > 20000
      )
        return jsonError("body", "메시지는 2만 자 이내로 입력하세요.", 400);
      hub.message(v.room, v.id, v.to, v.body.trim());
    } else if (v.action === "notes") {
      void hub.syncNotes(v.id);
    } else if (v.action === "approve")
      hub.approve(
        v.id,
        v.allow === true,
        typeof v.answer === "string" ? v.answer.slice(0, 12000) : undefined,
      );
    else if (["stop", "pause", "resume"].includes(v.action)) {
      if (v.role && !AGENTS.some((a) => a.key === v.role))
        return jsonError("role", "담당자를 확인하세요.", 400);
      await hub.control(v.id, v.action, v.role as ActiveRole | undefined);
    } else return jsonError("action", "지원하지 않는 요청입니다.", 400);
    return NextResponse.json({ ok: true }, { status: 202 });
  } catch (e) {
    return jsonError("live", (e as Error).message, 409);
  }
}

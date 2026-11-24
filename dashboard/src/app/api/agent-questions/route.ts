import { NextResponse } from "next/server";
import { getConfig } from "@/lib/env";
import { jsonError } from "@/lib/http";
import { asRole } from "@/lib/agent-questions";
import { setAndroidSync, startAndroidSync } from "@/lib/bluestacks";
import {
  captureQuestion,
  markQuestion,
  readQuestions,
  startQuestionSync,
} from "@/lib/question-inbox";
export const dynamic = "force-dynamic";
export function GET() {
  const dir = getConfig().localDir;
  if (!dir) return jsonError("local", "Windows 허브 전용", 404);
  try {
    startQuestionSync(dir);
    startAndroidSync(dir);
    return NextResponse.json(readQuestions(dir), {
      headers: { "Cache-Control": "no-store" },
    });
  } catch {
    return jsonError("read", "질문 수신함을 읽지 못했습니다.", 500);
  }
}
export async function POST(req: Request) {
  const dir = getConfig().localDir;
  if (
    !dir ||
    req.headers.get("origin") !==
      "http://127.0.0.1:" + (process.env.AGENT_HUB_LOCAL_PORT ?? "39217")
  )
    return jsonError("origin", "허브에서 열어 주세요.", 403);
  const input = await req.json().catch(() => null);
  if (input?.action === "android-sync" && typeof input.enabled === "boolean") {
    setAndroidSync(dir, input.enabled);
    return NextResponse.json({ ok: true });
  }
  if (input?.action === "capture") {
    const role = typeof input.role === "string" ? asRole(input.role) : undefined;
    if (!role || typeof input.id !== "string" || !/^[a-f\d-]{36}$/i.test(input.id) ||
      typeof input.question !== "string" || !input.question.trim() || input.question.length > 4000 ||
      (input.project !== undefined && (typeof input.project !== "string" || input.project.length > 120)) ||
      !["직접 입력", "스크린샷에서 확인", "선택한 창에서 확인", "연결된 기기에서 확인"].includes(input.method))
      return jsonError("input", "에이전트와 질문을 확인해 주세요. 질문은 4,000자까지 저장할 수 있습니다.", 400);
    try {
      const id = captureQuestion(dir, { id: input.id, role, question: input.question.trim(),
        method: input.method, project: input.project || undefined });
      return NextResponse.json({ id });
    } catch {
      return jsonError("capture", "저장하지 못했습니다. 프로젝트를 확인하고 다시 시도해 주세요.", 409);
    }
  }
  if (
    typeof input?.id !== "string" ||
    !/^[a-f0-9]{32}$/.test(input.id) ||
    typeof input.read !== "boolean"
  )
    return jsonError("input", "질문을 선택해 주세요.", 400);
  try {
    markQuestion(dir, input.id, input.read);
    return NextResponse.json({ ok: true });
  } catch {
    return jsonError("read", "질문 상태를 저장하지 못했습니다.", 409);
  }
}

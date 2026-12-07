import { NextResponse } from "next/server";
import { getConfig } from "@/lib/env";
import { jsonError } from "@/lib/http";
import { cueWebhookStatus, saveCueWebhook, controlCueWebhook, startCueWebhookBridge, queueCueWebhookVerification } from "@/lib/cue-webhook";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export function GET() {
  const dir = getConfig().localDir; if (!dir) return jsonError("local", "이 PC의 Agent Hub에서 사용하세요.", 404);
  startCueWebhookBridge(dir); return NextResponse.json(cueWebhookStatus(dir));
}
export async function POST(request: Request) {
  const dir = getConfig().localDir;
  if (!dir || request.headers.get("origin") !== "http://127.0.0.1:" + (process.env.AGENT_HUB_LOCAL_PORT ?? "39217")) return jsonError("origin", "이 PC의 Agent Hub에서 설정하세요.", 403);
  const body = await request.json().catch(() => null);
  try {
    if (body?.action === "connect") {
      if (typeof body.url !== "string" || body.url.length > 4096 || typeof body.headerName !== "string" || typeof body.headerValue !== "string") throw Error("Cue 트리거의 주소와 인증 헤더를 입력하세요.");
      await saveCueWebhook(dir, { url: body.url.trim(), headerName: body.headerName.trim(), headerValue: body.headerValue.trim() }, body.replyFrom);
    } else if (body?.action === "verify") {
      if (typeof body.id !== "string") throw Error("검증 요청 번호를 확인하세요.");
      queueCueWebhookVerification(dir, body.id);
    } else if (["pause", "resume", "android", "select"].includes(body?.action)) controlCueWebhook(dir, body.action);
    else throw Error("Cue 연결 작업을 선택하세요.");
    startCueWebhookBridge(dir); return NextResponse.json(cueWebhookStatus(dir));
  } catch {
    return jsonError("cue_webhook", body?.action === "connect"
      ? "Cue의 공식 웹훅 주소·인증 헤더·발신 계정을 확인하세요. 비밀 값은 Windows에만 보관합니다."
      : "Cue 연결 상태와 실제 검증 결과를 확인한 뒤 다시 시도하세요.", 409);
  }
}

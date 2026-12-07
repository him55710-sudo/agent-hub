import { NextResponse } from "next/server";
import { MAX_ITEMS } from "@/lib/constants";
import { getConfig } from "@/lib/env";
import { jsonError, normalizeText } from "@/lib/http";
import { pokeReady, sendPokeMessage } from "@/lib/poke";
import { savePokeKey } from "@/lib/poke-key";
import { openPokeTelegramDraft } from "@/lib/poke-telegram";

export const dynamic = "force-dynamic";

export function GET() {
  if (!getConfig().localDir) return jsonError("local_only", "Windows에서 Agent Hub를 열어 주세요.", 404);
  return NextResponse.json({ ok: true, configured: pokeReady() }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  const { localDir } = getConfig();
  if (!localDir) return jsonError("local_only", "Windows에서 Agent Hub를 열어 주세요.", 404);
  const origin = `http://127.0.0.1:${process.env.AGENT_HUB_LOCAL_PORT ?? "39217"}`;
  if (request.headers.get("origin") !== origin) {
    return jsonError("invalid_origin", "Agent Hub 화면에서 요청해 주세요.", 403);
  }
  const data = await request.json().catch(() => null) as { action?: unknown; key?: unknown; message?: unknown; payload?: unknown } | null;
  if (data?.action === "configure") {
    const key = typeof data.key === "string" ? data.key.trim() : "";
    if (!/^[!-~]{12,512}$/.test(key)) {
      return jsonError("invalid_poke_key", "Kitchen에서 발급한 V2 키를 입력해 주세요.", 400);
    }
    try {
      await savePokeKey(localDir, key);
      return NextResponse.json({ ok: true, configured: true });
    } catch {
      return jsonError("poke_key_storage_failed", "Windows 키 보관소에 저장하지 못했습니다.", 500);
    }
  }
  if (data?.action === "telegram-draft") {
    if (process.platform !== "win32") return jsonError("windows_only", "Windows에서 Telegram 초안을 열 수 있습니다.", 409);
    const message = normalizeText(data.message, MAX_ITEMS.dispatchMessage);
    if (!message) return jsonError("empty_message", "Poke에 보낼 내용을 입력하세요.", 400);

    try {
      await openPokeTelegramDraft(message);
      return NextResponse.json({ ok: true, message: "Telegram Desktop에서 Poke 초안을 확인하고 발송하세요." });
    } catch {
      return jsonError("telegram_open_failed", "Telegram Desktop을 열지 못했습니다. Telegram Desktop이 설치되어 있고 tg 링크로 열리는지 확인해 주세요.", 503);
    }
  }
  if (!pokeReady()) return jsonError("poke_not_configured", "Poke API 키가 설정되지 않았습니다.", 409);
  if(data?.action === "json") {
    const payload=data.payload;
    if(!payload || typeof payload!=="object" || Array.isArray(payload) || JSON.stringify(payload).length>32000)return jsonError("payload","32,000자 이내의 JSON 객체를 입력하세요.",400);
    const result=await sendPokeMessage(payload as Record<string, unknown>);
    return result.ok?NextResponse.json({ok:true,message:"Poke API가 JSON 요청을 접수했습니다."}):jsonError("poke_failed",result.message,502);
  }
  const message = normalizeText(data?.message, MAX_ITEMS.dispatchMessage);
  if (!message) return jsonError("empty_message", "Poke에 보낼 내용을 입력하세요.", 400);

  const result = await sendPokeMessage(data?.action === "message" ? message : `[TO:Poke] Agent Hub\n\n${message}`);
  if (!result.ok) return jsonError("poke_failed", result.message, 502);
  return NextResponse.json({ ok: true, message: "Poke API가 요청을 접수했습니다." });
}

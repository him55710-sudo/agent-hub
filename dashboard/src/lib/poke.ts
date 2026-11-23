import { getConfig } from "./env";

export function pokeReady(): boolean {
  return Boolean(getConfig().pokeKey);
}

export type PokeResult =
  | { ok: true }
  | { ok: false; status: number; message: string };

/**
 * Poke Inbound API (V2 키) — 오너 아이메시지 대화방을 즉시 깨웁니다.
 * https://poke.com/docs/api
 *   POST https://poke.com/api/v1/inbound/api-message
 *   Authorization: Bearer <V2 키>   body: { "message": "..." }
 */
export async function sendPokeMessage(message: string): Promise<PokeResult> {
  const { pokeKey } = getConfig();
  if (!pokeKey) {
    return { ok: false, status: 0, message: "POKE_API_KEY 가 설정되지 않았습니다." };
  }

  try {
    const response = await fetch("https://poke.com/api/v1/inbound/api-message", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${pokeKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ message }),
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    });

    const text = await response.text();
    if (!response.ok) {
      return {
        ok: false,
        status: response.status,
        message:
          response.status === 401
            ? "Poke 키가 유효하지 않습니다(401). Kitchen에서 만든 V2 키인지 확인하세요."
            : `Poke Inbound API ${response.status}: ${text.slice(0, 200)}`,
      };
    }

    let success = true;
    try {
      const parsed = JSON.parse(text) as { success?: boolean };
      if (typeof parsed.success === "boolean") success = parsed.success;
    } catch {
      // 응답이 비어 있어도 2xx 면 전달로 봅니다.
    }

    if (!success) {
      return { ok: false, status: response.status, message: "Poke 가 success:false 를 반환했습니다." };
    }

    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      status: 0,
      message: `Poke 연결 실패: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

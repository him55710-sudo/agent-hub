import { recordPokeStatus } from "./provider-status";
import { getConfig } from "./env";
import { quotaRetryAt } from "./continuity";
import { hasSavedPokeKey, readPokeKey } from "./poke-key";
import { readHostCredential } from "./host-credentials";

export function pokeReady(): boolean {
  const { localDir, pokeKey } = getConfig();
  if (localDir) {
    try { if (readHostCredential("poke-api-key")) return true; }
    catch { /* A missing provider credential should not stop the project engine. */ }
  }
  return Boolean(pokeKey || (localDir && hasSavedPokeKey(localDir)));
}

export type PokeResult =
  | { ok: true }
  | { ok: false; status: number; message: string; retryAt?: number };

/**
 * Poke Inbound API (V2 키). Poke가 요청을 받고 계정의 메신저 설정에 따라 응답합니다.
 * https://poke.com/docs/api
 *   POST https://poke.com/api/v1/inbound/api-message
 *   Authorization: Bearer <V2 키>   body: { "message": "..." }
 */
export async function sendPokeMessage(message: string | Record<string, unknown>, allowed = () => true): Promise<PokeResult> {
  const { localDir, pokeKey: environmentKey } = getConfig();
  let pokeKey = environmentKey;
  if (localDir) {
    try {
      pokeKey = readHostCredential("poke-api-key") ?? await readPokeKey(localDir) ?? environmentKey;
    } catch {
      if (!environmentKey) {
        return { ok: false, status: 0, message: "저장된 Poke 키를 읽지 못했습니다. 연동 화면에서 다시 저장해 주세요." };
      }
    }
  }
  if (!pokeKey) {
    return { ok: false, status: 0, message: "POKE_API_KEY 가 설정되지 않았습니다." };
  }

  try {
    if(!allowed())return {ok:false,status:409,message:"다른 대화로 전환되어 발송이 보관됐습니다."};
    const response = await fetch("https://poke.com/api/v1/inbound/api-message", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${pokeKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(typeof message === "string" ? { message } : message),
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    });

    if (!response.ok) {
      if(localDir) recordPokeStatus(localDir,response.status);
      return {
        ok: false,
        status: response.status,
        ...(response.status === 429 ? {retryAt: quotaRetryAt(response.headers.get("retry-after"))} : {}),
        message:
          response.status === 401
            ? "Poke 키가 유효하지 않습니다(401). Kitchen에서 만든 V2 키인지 확인하세요."
            : `Poke Inbound API 요청 실패 (${response.status}).`,
      };
    }

    const payload = await response.json().catch(() => null) as { success?: unknown } | null;
    if (payload?.success !== true) {
      return { ok: false, status: response.status, message: "Poke가 요청 접수를 확인하지 않았습니다." };
    }

    if(localDir) recordPokeStatus(localDir,200);
    return { ok: true };
  } catch {
    if(localDir) recordPokeStatus(localDir,0);
    return {
      ok: false,
      status: 0,
      message: "Poke API에 연결하지 못했습니다.",
    };
  }
}

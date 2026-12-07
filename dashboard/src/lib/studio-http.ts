import { getToken } from "next-auth/jwt";
import type { NextRequest } from "next/server";
import { googleLoginReady, secureHostedCookie, studioEnabled, studioInviteAdmin, studioInvitesRequired, studioOrigin } from "./hosted-access";
import { getStudioStore, isStudioError, StudioError } from "./studio-store";

export async function studioIdentity(request: NextRequest) {
  if (!studioEnabled()) throw new StudioError("워크스페이스를 찾을 수 없습니다.", 404);
  if (!googleLoginReady()) throw new StudioError("Google 로그인 설정을 준비하고 있습니다.", 503);
  const session = await getToken({
    req: request, secret: process.env.NEXTAUTH_SECRET, secureCookie: secureHostedCookie(),
  }).catch(() => null);
  if (typeof session?.autossStudio !== "string" || !session.autossStudio)
    throw new StudioError("Google 로그인이 필요합니다.", 401);
  return { owner: session.autossStudio, admin: studioInviteAdmin(session.email) };
}

export function studioAdmitted(identity: Awaited<ReturnType<typeof studioIdentity>>) {
  return !studioInvitesRequired() || identity.admin || getStudioStore().hasInviteAccess(identity.owner);
}

export async function studioOwner(request: NextRequest) {
  const identity = await studioIdentity(request);
  if (!studioAdmitted(identity)) throw new StudioError("작업실을 열려면 초대권이 필요합니다.", 403);
  return identity.owner;
}

export function requireStudioOrigin(request: Request) {
  const configured = studioOrigin();
  if (!configured || request.headers.get("origin") !== configured.origin)
    throw new StudioError("워크스페이스에서 다시 요청해 주세요.", 403);
}

export function studioJson(value: unknown, status = 200) {
  return Response.json(value, { status, headers: { "Cache-Control": "no-store" } });
}

export function studioFailure(error: unknown) {
  if (isStudioError(error)) return studioJson({ error: error.message }, error.status);
  console.error("Studio operation failed", error instanceof Error ? error.name : "unknown");
  return studioJson({ error: "워크스페이스 처리 중 오류가 발생했습니다." }, 500);
}

export async function studioBody(request: Request): Promise<Record<string, unknown>> {
  const mediaType = request.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  if (!request.body || mediaType !== "application/json")
    throw new StudioError("요청 내용을 확인해 주세요.");
  const reader = request.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0, text = "";
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > 170_000) throw new StudioError("요청이 너무 큽니다.", 413);
      text += decoder.decode(chunk.value, { stream: true });
    }
    const value = JSON.parse(text + decoder.decode());
    if (!value || typeof value !== "object" || Array.isArray(value)) throw Error();
    return value;
  } catch (error) {
    if (isStudioError(error)) throw error;
    throw new StudioError("요청 내용을 확인해 주세요.");
  } finally {
    await reader.cancel().catch(() => {});
  }
}

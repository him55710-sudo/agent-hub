import type { NextRequest } from "next/server";
import { studioInvitesRequired } from "@/lib/hosted-access";
import { requireStudioOrigin, studioBody, studioFailure, studioIdentity, studioJson } from "@/lib/studio-http";
import { getStudioStore, StudioError } from "@/lib/studio-store";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  try {
    if (!studioInvitesRequired()) throw new StudioError("초대권 기능을 찾을 수 없습니다.", 404);
    if (!(await studioIdentity(request)).admin) throw new StudioError("운영자만 볼 수 있습니다.", 403);
    return studioJson({ invites: getStudioStore().listInvites() });
  } catch (error) { return studioFailure(error); }
}

export async function POST(request: NextRequest) {
  try {
    if (!studioInvitesRequired()) throw new StudioError("초대권 기능을 찾을 수 없습니다.", 404);
    const identity = await studioIdentity(request);
    requireStudioOrigin(request);
    const body = await studioBody(request);
    if (body.action === "redeem") {
      if (!identity.admin) getStudioStore().redeemInvite(identity.owner, body.code);
      return studioJson({ ok: true });
    }
    if (!identity.admin) throw new StudioError("운영자만 초대권을 관리할 수 있습니다.", 403);
    if (body.action === "issue") return studioJson(getStudioStore().issueInvite(), 201);
    if (body.action === "revoke") {
      getStudioStore().revokeInvite(body.id);
      return studioJson({ ok: true });
    }
    throw new StudioError("초대권 동작을 확인해 주세요.");
  } catch (error) { return studioFailure(error); }
}

import type { NextRequest } from "next/server";
import { requireStudioOrigin, studioBody, studioFailure, studioJson, studioOwner } from "@/lib/studio-http";
import { StudioError } from "@/lib/studio-store";
import { withStudioWorkspace } from "@/lib/studio-persistence";
import { studioDownload } from "@/lib/studio-download";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  try {
    const owner = await studioOwner(request);
    if (request.nextUrl.searchParams.get("download") === "workspace") {
      const data = await withStudioWorkspace(owner, store => store.exportForUser(owner));
      return studioDownload(new TextEncoder().encode(JSON.stringify(data, null, 2)), "autoss-workspace.json", "application/json; charset=utf-8");
    }
    return studioJson(await withStudioWorkspace(owner, store => store.snapshot(owner, request.nextUrl.searchParams.get("run") ?? undefined)));
  } catch (error) { return studioFailure(error); }
}

export async function POST(request: NextRequest) {
  try {
    const owner = await studioOwner(request);
    requireStudioOrigin(request);
    const body = await studioBody(request);
    const value = await withStudioWorkspace(owner, store => { switch (body.action) {
      case "rename-workspace": return { workspace: store.renameWorkspace(owner, body.name) };
      case "delete-run": store.deleteRun(owner, body.id); return { ok: true };
      case "delete-workspace":
        if (body.confirm !== "DELETE") throw new StudioError("작업실 데이터 삭제를 확인해 주세요.");
        store.deleteWorkspaceData(owner); return { ok: true };
      case "add-local-agent": return { agent: store.addLocalAgent(owner, body) };
      case "pair": return store.pair(owner, body.agent);
      case "revoke": store.revoke(owner, body.agent); return { ok: true };
      case "start": return { run: store.start(owner, body) };
      case "pause": return { run: store.pause(owner, body.id, true) };
      case "resume": return { run: store.pause(owner, body.id, false) };
      default: throw new StudioError("지원하는 워크스페이스 동작을 선택해 주세요.");
    } });
    return studioJson(value, ["pair", "start", "add-local-agent"].includes(String(body.action)) ? 201 : 200);
  } catch (error) { return studioFailure(error); }
}

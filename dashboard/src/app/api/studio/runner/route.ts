import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { NextRequest } from "next/server";
import { studioEnabled } from "@/lib/hosted-access";
import { studioBody, studioFailure, studioJson, studioOwner } from "@/lib/studio-http";
import { StudioError } from "@/lib/studio-store";
import { withStudioRunner } from "@/lib/studio-persistence";
import { studioHealthStates, type StudioHealth } from "@/lib/studio-contract";
import { studioDownload } from "@/lib/studio-download";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  try {
    await studioOwner(request);
    const script = await readFile(resolve(process.cwd(), "public/downloads/studio-runner.mjs"), "utf8");
    return studioDownload(new TextEncoder().encode(script), "studio-runner.mjs", "application/octet-stream");
  } catch (error) { return studioFailure(error); }
}

export async function POST(request: Request) {
  try {
    if (!studioEnabled()) throw new StudioError("워크스페이스를 찾을 수 없습니다.", 404);
    const token = request.headers.get("authorization")?.match(/^Bearer (ast_[A-Za-z0-9_-]{43})$/)?.[1];
    if (!token) throw new StudioError("실행기 연결 코드가 필요합니다.", 401);
    const body = await studioBody(request);
    if (body.action === "connection") return studioJson(await withStudioRunner(token, store => store.runnerInfo(token)));
    if (body.protocol !== 2) throw new StudioError("최신 Studio 실행기를 내려받아 다시 연결해 주세요.", 426);
    if (body.action === "disconnect") {
      await withStudioRunner(token, store => store.disconnectRunner(token));
      return studioJson({ ok: true });
    }
    if (body.action === "pending-replies")
      return studioJson({ jobs: await withStudioRunner(token, store => store.pendingReplies(token)) });
    if (body.action === "reconcile-reply")
      return studioJson(await withStudioRunner(token, store => store.reconcileReply(token, body)));
    if (body.action === "claim") {
      const driver = body.driver;
      if (driver !== undefined && driver !== "hub" && driver !== "ollama")
        throw new StudioError("지원하는 실행기 모드를 선택해 주세요.");
      if (body.health !== undefined && !studioHealthStates.some(state => state === body.health))
        throw new StudioError("실행기 연결 상태를 확인해 주세요.");
      return studioJson(await withStudioRunner(token, store => store.claim(token, Date.now(), driver, body.health as StudioHealth | undefined)));
    }
    if (body.action === "settle") return studioJson(await withStudioRunner(token, store => store.settle(token, body)));
    throw new StudioError("지원하는 실행기 동작을 선택해 주세요.");
  } catch (error) { return studioFailure(error); }
}

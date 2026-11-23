import { NextResponse } from "next/server";
import { getConfig, repoUrl } from "@/lib/env";
import { listCodexRuns } from "@/lib/github";
import type { CodexRunsResponse } from "@/lib/types";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const limit = Math.min(Math.max(Number(url.searchParams.get("limit") ?? 8), 1), 30);

  const config = getConfig();
  const workflowUrl = `${repoUrl(config.githubRepo)}/actions/workflows/${config.codexWorkflow}`;

  if (!config.githubToken) {
    const payload: CodexRunsResponse = {
      ok: true,
      fetchedAt: new Date().toISOString(),
      configured: false,
      runs: [],
      workflowUrl,
      message: "GITHUB_TOKEN 이 없어 실행 기록을 읽지 않았습니다.",
    };
    return NextResponse.json(payload, { headers: { "Cache-Control": "no-store" } });
  }

  const result = await listCodexRuns(limit);

  const payload: CodexRunsResponse = {
    ok: true,
    fetchedAt: new Date().toISOString(),
    configured: true,
    runs: result.ok ? result.runs : [],
    workflowUrl,
    message: result.ok ? undefined : result.message,
  };

  return NextResponse.json(payload, { headers: { "Cache-Control": "no-store" } });
}

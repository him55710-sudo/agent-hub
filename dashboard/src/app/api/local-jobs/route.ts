import { NextResponse } from "next/server";
import { AGENTS } from "@/lib/agents";
import { MAX_ITEMS } from "@/lib/constants";
import { getConfig } from "@/lib/env";
import { jsonError, normalizeText } from "@/lib/http";
import { queueLocalJobs, readLocalRoundtable } from "@/lib/local-roundtable";
import { startLocalWorker } from "@/lib/local-worker";
import { IntegrationError } from "@/lib/notion";
import type { LocalJobsResponse } from "@/lib/types";

export const dynamic = "force-dynamic";

export function GET(request: Request) {
  const { localDir } = getConfig();
  if (!localDir) return jsonError("local_only", "Windows에서 Agent Hub를 열어 주세요.", 404);
  try {
    const worker = startLocalWorker(localDir);
    const { jobs = [], messages } = readLocalRoundtable(localDir);
    if (new URL(request.url).searchParams.get("view") === "workspace") {
      const byId = new Map(messages.map((m) => [m.rtId, m.body]));
      return NextResponse.json({ ok: true, connection: worker.connection, jobs: jobs.filter(j => j.role !== "Muse").map(j => ({ ...j, prompt: byId.get(j.requestRtId), answer: byId.get(j.resultRtId ?? "") })).reverse() });
    }
    return NextResponse.json({ ok: true, connection: worker.connection, jobs: jobs.slice(-100).reverse() } satisfies LocalJobsResponse);
  } catch (error) {
    if (error instanceof IntegrationError) return jsonError(error.code, error.message, error.status);
    throw error;
  }
}

export async function POST(request: Request) {
  const { localDir } = getConfig();
  if (!localDir) return jsonError("local_only", "Windows에서 Agent Hub를 열어 주세요.", 404);
  const input = await request.json().catch(() => null) as { target?: unknown; message?: unknown; priority?: unknown; chatId?: unknown; topic?: unknown } | null;
  const target = normalizeText(input?.target, 16);
  const message = normalizeText(input?.message, MAX_ITEMS.dispatchMessage);
  const roles = AGENTS.filter((agent) => target === "ALL" || target === agent.key).map((agent) => agent.key);
  if (!message || roles.length === 0) return jsonError("invalid_job", "역할과 작업 내용을 입력하세요.", 400);

  const worker = startLocalWorker(localDir);
  if (!worker.connection.ready) return jsonError("codex_unavailable", worker.connection.detail, 409);

  try {
    const priority = normalizeText(input?.priority, 8);
    const body = priority === "높음" || priority === "낮음" ? `${message}\n우선순위: ${priority}` : message;
    const chatId = input?.chatId;
    if (chatId !== undefined && (roles.length !== 1 || typeof chatId !== "string" || !/^[a-f0-9-]{36}$/i.test(chatId))) return jsonError("bad_chat", "대화 식별자가 올바르지 않습니다.", 400);
    const rtId = queueLocalJobs(localDir, roles, body, chatId, normalizeText(input?.topic, 100));
    return NextResponse.json({ ok: true, rtId, count: roles.length }, { status: 202 });
  } catch (error) {
    if (error instanceof IntegrationError) return jsonError(error.code, error.message, error.status);
    throw error;
  }
}

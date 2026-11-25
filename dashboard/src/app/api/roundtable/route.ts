import { readSourceRooms } from "@/lib/source-rooms";
import { readRuns } from "@/lib/project-engine";
import { readTeamFeed } from "@/lib/team-feed";
import { readFolders } from "@/lib/project-folders";
import { projectChoices } from "@/lib/project-plan";
import { NextResponse } from "next/server";
import { MAX_ITEMS } from "@/lib/constants";
import { getConfig } from "@/lib/env";
import { jsonError, normalizeText, asStringArray } from "@/lib/http";
import {
  appendLocalMessage,
  readLocalRoundtable,
} from "@/lib/local-roundtable";
import { appendRoundtableMessage, fetchRoundtableMessages } from "@/lib/notion";
import { IntegrationError } from "@/lib/notion";
import { deriveApprovals, maxRtNumber } from "@/lib/roundtable";
import type { RoundtableResponse, RtStatusKey } from "@/lib/types";

export const dynamic = "force-dynamic";

const STATUSES: RtStatusKey[] = [
  "미확인",
  "논의중",
  "합의완료",
  "오너승인대기",
];

export async function GET(request: Request) {
  const url = new URL(request.url);
  const requested = Number(url.searchParams.get("limit") ?? 60);
  const limit = Number.isFinite(requested)
    ? Math.min(Math.max(Math.trunc(requested), 1), 200)
    : 60;
  const { localDir } = getConfig();

  try {
    const log = localDir ? readLocalRoundtable(localDir) : undefined;
    let messages = log?.messages ?? (await fetchRoundtableMessages());
    const project = url.searchParams.get("project");
    if (project && localDir && log) {
      const steps = new Set(
        readRuns(localDir)
          .filter((r) => r.project === project)
          .flatMap((r) =>
            r.stages.flatMap((s) => [s.id, ...(s.previousAttempts || [])]),
          ),
      );
      for (const room of readSourceRooms(localDir).filter(
        (r) => r.project === project && r.kind === "chat",
      ))
        steps.add(room.id);
      const refs = new Set(
        log.jobs
          ?.filter((j) => j.chatId && steps.has(j.chatId))
          .flatMap((j) => [j.requestRtId, j.resultRtId]),
      );
      for (const m of messages) if (m.projectId === project) refs.add(m.rtId);
      messages = messages.filter(
        (m) => refs.has(m.rtId) || Boolean(m.thread && refs.has(m.thread)),
      );
    }
    const maxRt = maxRtNumber(messages);
    const sliced = messages.slice(-limit);
    const approvals = deriveApprovals(messages, Boolean(localDir));

    const payload: RoundtableResponse = {
      ok: true,
      fetchedAt: new Date().toISOString(),
      messages: sliced,
      total: messages.length,
      maxRt: maxRt ? `RT-${maxRt}` : null,
      truncated: messages.length > sliced.length,
      approvals,
    };

    return NextResponse.json(payload, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    if (error instanceof IntegrationError) {
      return jsonError(error.code, error.message, error.status, error.detail);
    }
    return jsonError(
      "roundtable_failed",
      "라운드테이블을 읽지 못했습니다.",
      502,
      error instanceof Error ? error.message : String(error),
    );
  }
}

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError("invalid_json", "JSON 본문이 필요합니다.", 400);
  }

  const input = (body ?? {}) as {
    from?: unknown;
    to?: unknown;
    status?: unknown;
    body?: unknown;
    links?: unknown;
    thread?: unknown;
    next?: unknown;
    projectId?: unknown;
  };

  const messageBody = normalizeText(input.body, 1500);
  if (!messageBody)
    return jsonError("empty_body", "본문이 비어 있습니다.", 400);

  const to = normalizeText(input.to, 24) || "All";
  const from = normalizeText(input.from, 24) || "오너";
  const status = (normalizeText(input.status, 24) || "미확인") as RtStatusKey;
  if (!STATUSES.includes(status)) {
    return jsonError(
      "invalid_status",
      "상태는 미확인/논의중/합의완료/오너승인대기 중 하나입니다.",
      400,
    );
  }

  const links = asStringArray(input.links, 4, 400).filter((link) =>
    /^https?:\/\//.test(link),
  );
  const thread = normalizeText(input.thread, 24) || undefined;
  const next = normalizeText(input.next, 200) || undefined;
  const projectId =
    typeof input.projectId === "string" ? input.projectId : undefined;

  try {
    const input = {
      from,
      to,
      status,
      body: messageBody,
      links: links.length > 0 ? links : undefined,
      thread,
      next,
    };
    const { localDir } = getConfig();
    if (
      projectId &&
      (!localDir ||
        (!projectChoices(
          readTeamFeed(localDir).tasks,
          readFolders(localDir),
        ).some((p) => p.id === projectId) &&
          !readRuns(localDir).some((r) => r.project === projectId)))
    )
      return jsonError("project", "프로젝트를 확인하세요.", 400);
    const created = localDir
      ? { ...appendLocalMessage(localDir, { ...input, projectId }), url: "/" }
      : await appendRoundtableMessage(input);

    return NextResponse.json(
      { ok: true, ...created, maxItems: MAX_ITEMS.roundtable },
      { status: 201 },
    );
  } catch (error) {
    if (error instanceof IntegrationError) {
      return jsonError(error.code, error.message, error.status, error.detail);
    }
    return jsonError(
      "append_failed",
      "라운드테이블에 쓰지 못했습니다.",
      502,
      error instanceof Error ? error.message : String(error),
    );
  }
}

export async function PATCH() {
  // 승인 큐 미리보기용: 파싱만 하고 쓰지 않습니다.
  try {
    const { localDir } = getConfig();
    const messages = localDir
      ? readLocalRoundtable(localDir).messages
      : await fetchRoundtableMessages();
    const { pending, decisions } = deriveApprovals(messages, Boolean(localDir));
    return NextResponse.json({ ok: true, pending, decisions });
  } catch (error) {
    if (error instanceof IntegrationError) {
      return jsonError(error.code, error.message, error.status, error.detail);
    }
    return jsonError(
      "roundtable_failed",
      "승인 큐를 계산하지 못했습니다.",
      502,
    );
  }
}

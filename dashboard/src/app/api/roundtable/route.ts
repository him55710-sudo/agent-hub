import { NextResponse } from "next/server";
import { MAX_ITEMS } from "@/lib/constants";
import { jsonError, normalizeText, asStringArray } from "@/lib/http";
import { appendRoundtableMessage, fetchRoundtableMessages } from "@/lib/notion";
import { IntegrationError } from "@/lib/notion";
import { deriveApprovals, maxRtNumber } from "@/lib/roundtable";
import type { RoundtableResponse, RtStatusKey } from "@/lib/types";

export const dynamic = "force-dynamic";

const STATUSES: RtStatusKey[] = ["미확인", "논의중", "합의완료", "오너승인대기"];

export async function GET(request: Request) {
  const url = new URL(request.url);
  const limit = Math.min(Math.max(Number(url.searchParams.get("limit") ?? 60), 1), 200);

  try {
    const messages = await fetchRoundtableMessages();
    const maxRt = maxRtNumber(messages);
    const sliced = messages.slice(-limit);
    const approvals = deriveApprovals(messages);

    const payload: RoundtableResponse = {
      ok: true,
      fetchedAt: new Date().toISOString(),
      messages: sliced,
      total: messages.length,
      maxRt: maxRt ? `RT-${maxRt}` : null,
      truncated: messages.length > sliced.length,
      approvals,
    };

    return NextResponse.json(payload, { headers: { "Cache-Control": "no-store" } });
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

  const input = body as {
    from?: unknown;
    to?: unknown;
    status?: unknown;
    body?: unknown;
    links?: unknown;
    thread?: unknown;
    next?: unknown;
  };

  const messageBody = normalizeText(input.body, 1500);
  if (!messageBody) return jsonError("empty_body", "본문이 비어 있습니다.", 400);

  const to = normalizeText(input.to, 24) || "All";
  const from = normalizeText(input.from, 24) || "오너";
  const status = (normalizeText(input.status, 24) || "미확인") as RtStatusKey;
  if (!STATUSES.includes(status)) {
    return jsonError("invalid_status", "상태는 미확인/논의중/합의완료/오너승인대기 중 하나입니다.", 400);
  }

  const links = asStringArray(input.links, 4, 400).filter((link) => /^https?:\/\//.test(link));
  const thread = normalizeText(input.thread, 24) || undefined;
  const next = normalizeText(input.next, 200) || undefined;

  try {
    const created = await appendRoundtableMessage({
      from,
      to,
      status,
      body: messageBody,
      links: links.length > 0 ? links : undefined,
      thread,
      next,
    });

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

export async function PATCH(request: Request) {
  // 승인 큐 미리보기용: 파싱만 하고 쓰지 않습니다.
  try {
    const messages = await fetchRoundtableMessages();
    const { pending, decisions } = deriveApprovals(messages);
    return NextResponse.json({ ok: true, pending, decisions });
  } catch (error) {
    if (error instanceof IntegrationError) {
      return jsonError(error.code, error.message, error.status, error.detail);
    }
    return jsonError("roundtable_failed", "승인 큐를 계산하지 못했습니다.", 502);
  }
}

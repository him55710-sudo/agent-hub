import { NextResponse } from "next/server";
import { getConfig, kstStamp } from "@/lib/env";
import { jsonError, normalizeText } from "@/lib/http";
import { appendLocalMessage } from "@/lib/local-roundtable";
import { appendRoundtableMessage, IntegrationError } from "@/lib/notion";
import type { RtStatusKey } from "@/lib/types";

export const dynamic = "force-dynamic";

/**
 * 오너 승인 카드에 대한 답을 라운드테이블에 기록합니다.
 * 본문에 [OWNER:APPROVED] / [OWNER:REJECTED] 를 남겨야 감사 로그로 인정됩니다.
 */
export async function POST(request: Request) {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return jsonError("invalid_json", "JSON 본문이 필요합니다.", 400);
  }

  const input = (raw ?? {}) as {
    rtId?: unknown;
    decision?: unknown;
    title?: unknown;
    note?: unknown;
  };

  const rtId = normalizeText(input.rtId, 10).toUpperCase();
  const config = getConfig();
  const rtPattern = config.localDir ? /^RT-\d{4,7}$/ : /^RT-\d{4}$/;
  if (!rtPattern.test(rtId)) {
    return jsonError("invalid_rt", "대상 카드 번호(RT-0000)가 필요합니다.", 400);
  }

  const decisionRaw = normalizeText(input.decision, 12).toUpperCase();
  if (decisionRaw !== "APPROVED" && decisionRaw !== "REJECTED") {
    return jsonError("invalid_decision", "decision 은 APPROVED 또는 REJECTED 입니다.", 400);
  }

  const title = normalizeText(input.title, 140);
  const note = normalizeText(input.note, 300);

  if (!config.localDir && !config.notionToken) {
    return jsonError(
      "notion_not_configured",
      "NOTION_TOKEN 이 없어 승인 기록을 남길 수 없습니다.",
      400,
    );
  }

  const stamp = kstStamp();
  const lines = [
    `[OWNER:${decisionRaw}] ${rtId}`,
    title ? `카드: ${title}` : `카드: ${rtId}`,
    `응답: ${stamp} KST · 관제 대시보드에서 오너가 직접 클릭 (${decisionRaw === "APPROVED" ? "승인" : "반려"})`,
  ];
  if (note) lines.push(`메모: ${note}`);

  try {
    const status: RtStatusKey = decisionRaw === "APPROVED" ? "합의완료" : "논의중";
    const input = {
      from: "오너",
      to: "All",
      status,
      body: lines.join("\n"),
      thread: rtId,
      next: decisionRaw === "APPROVED" ? "담당 에이전트가 승인 범위 안에서 실행" : "쟁점 재정리 후 재상정",
    };
    const created = config.localDir
      ? { ...appendLocalMessage(config.localDir, input, { rtId, decision: decisionRaw }), url: "/" }
      : await appendRoundtableMessage(input);

    return NextResponse.json({
      ok: true,
      rtId: created.rtId,
      blockId: created.blockId,
      url: created.url,
      decision: decisionRaw,
      targetRt: rtId,
      at: config.localDir ? created.at : stamp,
    });
  } catch (error) {
    if (error instanceof IntegrationError) {
      return jsonError(error.code, error.message, error.status, error.detail);
    }
    return jsonError(
      "approval_failed",
      "승인 기록을 남기지 못했습니다.",
      502,
      error instanceof Error ? error.message : String(error),
    );
  }
}

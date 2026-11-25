import { NextResponse } from "next/server";
import { MAX_ITEMS } from "@/lib/constants";
import { getConfig } from "@/lib/env";
import { jsonError, normalizeText } from "@/lib/http";
import { appendLocalMessage } from "@/lib/local-roundtable";
import { appendRoundtableMessage, IntegrationError } from "@/lib/notion";
import { dispatchCodexRun, githubReady } from "@/lib/github";
import { pokeReady, sendPokeMessage } from "@/lib/poke";
import type {
  ChannelResult,
  DispatchResponse,
  DispatchTarget,
  DispatchType,
  RtStatusKey,
} from "@/lib/types";

export const dynamic = "force-dynamic";

const TARGETS: DispatchTarget[] = [
  "ALL",
  "Cue",
  "Pickle",
  "Dot",
  "Vooy",
  "Instinct",
  "Poke",
  "Codex",
];
const TYPES: DispatchType[] = ["지시", "토론", "승인", "Codex 실행"];
const PRIORITIES = ["높음", "보통", "낮음"] as const;

const STATUS_BY_TYPE: Record<DispatchType, RtStatusKey> = {
  지시: "미확인",
  토론: "논의중",
  승인: "합의완료",
  "Codex 실행": "논의중",
};

function reasonOf(error: unknown): string {
  if (error instanceof IntegrationError) return error.message;
  if (error instanceof Error) return error.message;
  return String(error);
}

export async function POST(request: Request) {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return jsonError("invalid_json", "JSON 본문이 필요합니다.", 400);
  }

  const input = (raw ?? {}) as {
    target?: unknown;
    type?: unknown;
    message?: unknown;
    priority?: unknown;
  };

  const targetRaw = normalizeText(input.target, 12);
  const target = TARGETS.find((item) => item.toLowerCase() === targetRaw.toLowerCase());
  if (!target) {
    return jsonError("invalid_target", `대상은 ${TARGETS.join(" / ")} 중 하나입니다.`, 400);
  }

  const type = normalizeText(input.type, 16) as DispatchType;
  if (!TYPES.includes(type)) {
    return jsonError("invalid_type", `유형은 ${TYPES.join(" / ")} 중 하나입니다.`, 400);
  }

  const message = normalizeText(input.message, MAX_ITEMS.dispatchMessage);
  if (!message) {
    return jsonError("empty_message", "보낼 내용을 입력하세요.", 400);
  }

  const priorityRaw = normalizeText(input.priority, 8);
  const priority = (PRIORITIES as readonly string[]).includes(priorityRaw) ? priorityRaw : null;

  const config = getConfig();
  if (config.localDir) {
    const body = priority && priority !== "보통" ? `${message}\n우선순위: ${priority}` : message;
    try {
      const { rtId } = appendLocalMessage(config.localDir, {
        from: "오너",
        to: target,
        status: type === "승인" ? "오너승인대기" : STATUS_BY_TYPE[type],
        body,
      });
      return NextResponse.json({
        ok: true,
        rtId,
        results: [{ channel: "local", status: "ok", rtId }],
        message: `${rtId} ${type === "승인" ? "승인 요청" : "메모"} 저장`,
      } satisfies DispatchResponse);
    } catch (error) {
      if (error instanceof IntegrationError) return jsonError(error.code, error.message, error.status);
      throw error;
    }
  }

  const results: ChannelResult[] = [];
  let rtId: string | null = null;

  /* 1) Notion 라운드테이블 — 모든 명령의 원본 기록 */
  if (config.notionToken) {
    const bodyLines = [message];
    if (priority && priority !== "보통") bodyLines.push(`우선순위: ${priority}`);
    if (target === "Codex") bodyLines.push("요청 경로: Windows PC codex-runner.yml");

    try {
      const created = await appendRoundtableMessage({
        from: "오너",
        to: target,
        status: STATUS_BY_TYPE[type],
        body: bodyLines.join("\n"),
      });
      rtId = created.rtId;
      results.push({ channel: "notion", status: "ok", rtId: created.rtId, url: created.url });
    } catch (error) {
      results.push({ channel: "notion", status: "error", reason: reasonOf(error) });
    }
  } else {
    results.push({
      channel: "notion",
      status: "skipped",
      reason: "NOTION_TOKEN 미설정 — 라운드테이블에 기록하지 못했습니다.",
    });
  }

  /* 2) Poke Inbound API — 계정에 설정된 메신저를 통해 요청 처리 */
  const wantsPoke = target === "Poke" || target === "ALL";
  if (!wantsPoke) {
    results.push({
      channel: "poke",
      status: "skipped",
      reason: "대상이 Poke 또는 ALL 일 때만 깨웁니다.",
    });
  } else if (!pokeReady()) {
    results.push({ channel: "poke", status: "skipped", reason: "POKE_API_KEY 미설정." });
  } else {
    const pokeLines = [`[TO:${target}]${rtId ? ` [${rtId}]` : ""} 오너 ${type}`];
    pokeLines.push("");
    pokeLines.push(message);
    pokeLines.push("");
    pokeLines.push("— 오너 관제 대시보드에서 발신. 회신은 노션 라운드테이블에 남겨 주세요.");
    const poke = await sendPokeMessage(pokeLines.join("\n"));
    results.push(
      poke.ok
        ? { channel: "poke", status: "ok" }
        : { channel: "poke", status: "error", reason: poke.message },
    );
  }

  /* 3) GitHub Actions codex-runner.yml — 오너 Windows PC 로컬 Codex */
  const wantsCodex = target === "Codex" || type === "Codex 실행";
  if (!wantsCodex) {
    results.push({
      channel: "codex",
      status: "skipped",
      reason: "대상 Codex 또는 유형 「Codex 실행」일 때만 돌립니다.",
    });
  } else if (!githubReady()) {
    results.push({ channel: "codex", status: "skipped", reason: "GITHUB_TOKEN 미설정." });
  } else {
    const dispatch = await dispatchCodexRun({
      taskPrompt: message,
      rtId: rtId ?? undefined,
      targetRepo: config.githubRepo,
    });
    results.push(
      dispatch.ok
        ? { channel: "codex", status: "ok", runUrl: dispatch.runUrl, runId: dispatch.runId }
        : { channel: "codex", status: "error", reason: dispatch.message },
    );
  }

  const okChannels = results.filter((r) => r.status === "ok");
  const ok = okChannels.length > 0;

  const summaryParts: string[] = [];
  const notionResult = results.find((r) => r.channel === "notion");
  if (notionResult?.status === "ok") summaryParts.push(`${notionResult.rtId} 기록`);
  const pokeResult = results.find((r) => r.channel === "poke");
  if (pokeResult?.status === "ok") summaryParts.push("Poke API 접수");
  if (pokeResult?.status === "error") summaryParts.push("Poke 실패");
  const codexResult = results.find((r) => r.channel === "codex");
  if (codexResult?.status === "ok") summaryParts.push("Codex 실행 요청");

  const payload: DispatchResponse = {
    ok,
    rtId,
    results,
    message:
      summaryParts.length > 0
        ? summaryParts.join(" · ")
        : "어느 채널에도 전달하지 못했습니다. 설정을 확인하세요.",
  };

  return NextResponse.json(payload, { status: ok ? 200 : 502 });
}

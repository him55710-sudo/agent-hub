import { getConfig, kstStamp, roundtableUrl } from "./env";
import { maxRtNumber, parseRoundtableBlocks, type NotionBlock } from "./roundtable";
import type { RtMessage, RtStatusKey } from "./types";

const NOTION_VERSION = "2022-06-28";
const NOTION_API = "https://api.notion.com/v1";

export class IntegrationError extends Error {
  code: string;
  status: number;
  detail?: string;

  constructor(code: string, message: string, status = 500, detail?: string) {
    super(message);
    this.name = "IntegrationError";
    this.code = code;
    this.status = status;
    this.detail = detail;
  }
}

type NotionChildrenResponse = {
  results: NotionBlock[];
  has_more: boolean;
  next_cursor: string | null;
};

async function notionFetch<T>(path: string, token: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${NOTION_API}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      "Notion-Version": NOTION_VERSION,
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
    cache: "no-store",
    signal: AbortSignal.timeout(20_000),
  });

  const text = await response.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }

  if (!response.ok) {
    const upstream = (json as { message?: string } | null)?.message ?? `Notion API ${response.status}`;

    // 업스트림 401/403/404 를 그대로 401 로 돌려주면 브라우저가 "세션 만료"로 오해합니다.
    // 이 서버 API 의 인증 실패가 아니므로 항상 502(게이트웨이 오류)로 감싸 전달합니다.
    let code = "notion_api_error";
    let message = upstream;
    if (response.status === 401 || response.status === 403) {
      code = "notion_unauthorized";
      message =
        "노션 토큰이 유효하지 않거나 권한이 없습니다(401/403). 통합 토큰 값과, 라운드테이블 페이지 ⋯ → Connections 에 그 통합이 추가됐는지 확인하세요.";
    } else if (response.status === 404) {
      code = "notion_not_found";
      message =
        "노션 페이지/블록을 찾을 수 없습니다(404). NOTION_ROUNDTABLE_ID 와 페이지 Connections 공유를 확인하세요.";
    } else if (response.status === 429) {
      code = "notion_rate_limited";
      message = "노션 API 호출 한도에 걸렸습니다(429). 새로고침 주기를 15초 이상으로 늘려 주세요.";
    }

    throw new IntegrationError(code, message, 502, `HTTP ${response.status} · ${text.slice(0, 300)}`);
  }

  return json as T;
}

async function fetchAllChildren(
  blockId: string,
  token: string,
  maxPages = 12,
): Promise<NotionBlock[]> {
  const all: NotionBlock[] = [];
  let cursor: string | undefined;

  for (let page = 0; page < maxPages; page += 1) {
    const params = new URLSearchParams({ page_size: "100" });
    if (cursor) params.set("start_cursor", cursor);

    const data = await notionFetch<NotionChildrenResponse>(
      `/blocks/${blockId}/children?${params.toString()}`,
      token,
    );

    all.push(...data.results);
    if (!data.has_more || !data.next_cursor) break;
    cursor = data.next_cursor;
  }

  return all;
}

export function notionReady(): boolean {
  return Boolean(getConfig().notionToken);
}

/** 라운드테이블 페이지의 RT 메시지 전체 (오래된 순) */
export async function fetchRoundtableMessages(): Promise<RtMessage[]> {
  const { notionToken, roundtableId } = getConfig();
  if (!notionToken) {
    throw new IntegrationError(
      "notion_not_configured",
      "NOTION_TOKEN 이 설정되지 않았습니다. dashboard/.env.local 에 토큰을 넣고 다시 시작하세요.",
      400,
    );
  }

  const blocks = await fetchAllChildren(roundtableId, notionToken);
  return parseRoundtableBlocks(blocks);
}

/* ────────────────────────────── 쓰기 ────────────────────────────── */

type RichTextRequest = {
  type: "text";
  text: { content: string; link?: { url: string } | null };
  annotations?: { bold?: boolean; code?: boolean };
};

const MAX_TEXT_CHUNK = 1900;
const LINK_PATTERN = /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<>"'()[\]]+)/g;

function chunk(text: string): string[] {
  if (text.length <= MAX_TEXT_CHUNK) return [text];
  const parts: string[] = [];
  for (let i = 0; i < text.length; i += MAX_TEXT_CHUNK) {
    parts.push(text.slice(i, i + MAX_TEXT_CHUNK));
  }
  return parts;
}

function plainRuns(content: string): RichTextRequest[] {
  return chunk(content).map((piece) => ({
    type: "text" as const,
    text: { content: piece },
  }));
}

function linkRuns(label: string, url: string): RichTextRequest[] {
  return chunk(label).map((piece) => ({
    type: "text" as const,
    text: { content: piece, link: { url } },
  }));
}

/**
 * 평문/마크다운 본문을 Notion rich_text 배열로 바꿉니다.
 * [라벨](url) 과 맨 URL 은 실제 링크 블록으로 승격합니다.
 */
export function toRichText(markdown: string): RichTextRequest[] {
  const runs: RichTextRequest[] = [];
  let lastIndex = 0;

  for (const match of markdown.matchAll(LINK_PATTERN)) {
    const index = match.index ?? 0;
    if (index > lastIndex) runs.push(...plainRuns(markdown.slice(lastIndex, index)));

    if (match[1] && match[2]) {
      runs.push(...linkRuns(match[1], match[2]));
    } else if (match[3]) {
      const url = match[3].replace(/[).,;:]+$/, "");
      runs.push(...linkRuns(url, url));
    }
    lastIndex = index + match[0].length;
  }

  if (lastIndex < markdown.length) runs.push(...plainRuns(markdown.slice(lastIndex)));
  if (runs.length === 0) runs.push(...plainRuns(" "));

  // Notion 은 블록당 rich_text 100개까지 — 넘치면 평문 한 덩어리로 낮춥니다.
  if (runs.length > 90) return plainRuns(markdown);

  return runs;
}

export type AppendInput = {
  from: string;
  to: string;
  status: RtStatusKey;
  body: string;
  links?: string[];
  thread?: string;
  next?: string;
};

/**
 * 라운드테이블 페이지 맨 끝에 규약 형식 메시지 1건을 추가합니다.
 * 헤더(paragraph, 굵게) + 본문(quote) 두 블록.
 */
export async function appendRoundtableMessage(input: AppendInput): Promise<{
  rtId: string;
  at: string;
  blockId: string;
  url: string;
}> {
  const { notionToken, roundtableId } = getConfig();
  if (!notionToken) {
    throw new IntegrationError(
      "notion_not_configured",
      "NOTION_TOKEN 이 설정되지 않았습니다.",
      400,
    );
  }

  const existing = await fetchRoundtableMessages();
  const last = maxRtNumber(existing);
  const nextNumber = String(Number.parseInt(last ?? "0", 10) + 1).padStart(4, "0");
  const rtId = `RT-${nextNumber}`;
  const at = kstStamp();

  const header = `[${rtId}] [FROM:${input.from}][TO:${input.to}] ${at} KST · ${input.status}`;

  const lines: string[] = [input.body.trim()];
  if (input.links && input.links.length > 0) {
    lines.push(`근거: ${input.links.join(" · ")}`);
  }
  lines.push(
    input.next
      ? `↳ 스레드 ${input.thread ?? "새 스레드"} · 다음: ${input.next}`
      : `↳ 스레드 ${input.thread ?? "새 스레드"}`,
  );

  const children = [
    {
      object: "block",
      type: "paragraph",
      paragraph: {
        rich_text: [
          {
            type: "text",
            text: { content: header },
            annotations: { bold: true },
          },
        ],
      },
    },
    {
      object: "block",
      type: "quote",
      quote: {
        rich_text: toRichText(lines.join("\n")),
      },
    },
  ];

  const created = await notionFetch<{ results: { id: string }[] }>(
    `/blocks/${roundtableId}/children`,
    notionToken,
    {
      method: "PATCH",
      body: JSON.stringify({ children }),
    },
  );

  return {
    rtId,
    at,
    blockId: created.results?.[0]?.id ?? "",
    url: roundtableUrl(roundtableId),
  };
}

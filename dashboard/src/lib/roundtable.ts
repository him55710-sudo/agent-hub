import type {
  ApprovalDecision,
  ApprovalGate,
  ApprovalItem,
  RtLink,
  RtMessage,
  RtStatusKey,
} from "./types";

/* ────────────────────────────── Notion 블록 최소 타입 ────────────────────────────── */

export type NotionRichText = {
  plain_text?: string;
  href?: string | null;
};

export type NotionBlock = {
  id: string;
  type: string;
  has_children?: boolean;
  [key: string]: unknown;
};

/** 블록 하나의 plain text (rich_text 배열을 이어붙임) */
export function blockText(block: NotionBlock): string {
  const payload = block[block.type] as { rich_text?: NotionRichText[] } | undefined;
  const rich = payload?.rich_text;
  if (!Array.isArray(rich)) return "";
  return rich.map((part) => part.plain_text ?? "").join("");
}

/* ────────────────────────────── 파싱 규칙 ────────────────────────────── */

const HEADER_RE = /^\s*\[RT-(\d{4})\]\s*/;
const STATUS_ORDER: RtStatusKey[] = ["오너승인대기", "합의완료", "논의중", "미확인"];

/** 헤더 블록으로 인정하는 타입 (코드 예시 블록은 제외) */
const HEADER_TYPES = new Set(["paragraph", "quote", "bulleted_list_item", "callout"]);

/** 본문으로 이어붙이는 타입 */
const BODY_TYPES = new Set([
  "paragraph",
  "quote",
  "bulleted_list_item",
  "numbered_list_item",
  "callout",
  "code",
  "toggle",
]);

const GATE_RULES: { gate: ApprovalGate; words: string[] }[] = [
  {
    gate: "대외 제출·발송",
    words: ["제출", "발송", "게시", "업로드", "접수", "메일", "DM", "접촉", "문의", "공개"],
  },
  {
    gate: "결제·구매",
    words: ["결제", "구매", "유료", "플랜", "구독", "등록비", "입금", "충전"],
  },
  {
    gate: "계정·보안",
    words: ["계정", "비밀번호", "보안", "삭제", "취소", "개인정보", "신분증", "주소", "계좌"],
  },
  {
    gate: "OTP·본인 인증",
    words: ["OTP", "인증", "캡차", "2단계", "본인확인"],
  },
];

export function classifyGates(text: string): ApprovalGate[] {
  const hits = GATE_RULES.filter((rule) => rule.words.some((w) => text.includes(w))).map(
    (rule) => rule.gate,
  );
  return hits.length > 0 ? hits : ["기타 판단"];
}

export function extractLinks(text: string): RtLink[] {
  const out: RtLink[] = [];
  const seen = new Set<string>();

  for (const match of text.matchAll(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g)) {
    const url = match[2];
    if (seen.has(url)) continue;
    seen.add(url);
    out.push({ label: match[1].trim(), url });
  }

  for (const match of text.matchAll(/https?:\/\/(?:[^\s<>"'()[\]]+)/g)) {
    const url = match[0].replace(/[).,;:]+$/, "");
    if (seen.has(url)) continue;
    seen.add(url);
    out.push({ label: url.replace(/^https?:\/\//, "").slice(0, 64), url });
  }

  return out.slice(0, 8);
}

function stripLinks(text: string): string {
  return text.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, "$1");
}

function parseHeader(rest: string) {
  const fromMatches = [...rest.matchAll(/\[FROM:([^\]]+)\]/g)].map((m) => m[1].trim());
  const toMatches = [...rest.matchAll(/\[TO:([^\]]+)\]/g)].flatMap((m) =>
    m[1]
      .split(/[,/]/)
      .map((s) => s.trim())
      .filter(Boolean),
  );
  const relayMatch = /\[relayed by ([^\]]+)\]/i.exec(rest);

  const tail = rest
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  const segments = tail
    .split("·")
    .map((s) => s.trim())
    .filter(Boolean);

  const at = segments[0] ?? "";
  const status = segments.slice(1).join(" · ");
  const statusKey: RtMessage["statusKey"] =
    STATUS_ORDER.find((key) => status.includes(key)) ?? "기타";

  return {
    from: fromMatches[0] ?? "?",
    to: toMatches,
    relayedBy: relayMatch ? relayMatch[1].trim() : null,
    at,
    status,
    statusKey,
  };
}

function parseBody(raw: string) {
  const kept: string[] = [];
  let thread: string | null = null;
  let next: string | null = null;

  for (const line of raw.split(/\r?\n/)) {
    const arrowIndex = line.indexOf("↳");

    // "↳" 는 보통 줄 머리에 오지만, 본문 끝에 붙어 오는 경우도 있다 (RT-0008).
    if (arrowIndex >= 0) {
      const before = line.slice(0, arrowIndex).trim().replace(/[·,;]\s*$/, "").trim();
      if (before) kept.push(before);

      const after = line.slice(arrowIndex + 1).trim();
      const threadMatch = /스레드\s*([^·]+)/.exec(after);
      const nextMatch = /다음\s*:\s*([\s\S]+)$/.exec(after);
      if (threadMatch) thread = threadMatch[1].trim() || null;
      if (nextMatch) next = nextMatch[1].trim() || null;
      continue;
    }

    kept.push(line.replace(/\s+$/, ""));
  }

  return { body: kept.join("\n").trim(), thread, next };
}

/**
 * 라운드테이블 페이지의 자식 블록(문서 순서)을 RT 메시지 배열로 바꿉니다.
 * 헤더(paragraph) + 본문(quote 등) 짝 구조를 그대로 따릅니다.
 */
export function parseRoundtableBlocks(blocks: NotionBlock[]): RtMessage[] {
  const messages: RtMessage[] = [];
  let current: { number: string; blockId: string; rest: string; body: string[] } | null = null;

  const flush = () => {
    if (!current) return;
    const header = parseHeader(current.rest);
    const parsed = parseBody(current.body.join("\n"));
    messages.push({
      rtId: `RT-${current.number}`,
      number: current.number,
      blockId: current.blockId,
      from: header.from,
      to: header.to.length > 0 ? header.to : ["All"],
      at: header.at,
      status: header.status,
      statusKey: header.statusKey,
      relayedBy: header.relayedBy,
      body: parsed.body,
      thread: parsed.thread,
      next: parsed.next,
      links: extractLinks(parsed.body),
    });
    current = null;
  };

  for (const block of blocks) {
    const text = blockText(block);
    const headerMatch = HEADER_TYPES.has(block.type) ? HEADER_RE.exec(text) : null;

    if (headerMatch && !text.includes("형식 예시")) {
      flush();
      current = { number: headerMatch[1], blockId: block.id, rest: text.slice(headerMatch[0].length), body: [] };
      continue;
    }

    if (!current) continue;

    if (block.type.startsWith("heading_")) {
      flush();
      continue;
    }

    if (BODY_TYPES.has(block.type) && text.trim()) {
      current.body.push(text);
    }
  }

  flush();
  return messages;
}

/** 가장 큰 RT 번호 (없으면 null) */
export function maxRtNumber(messages: RtMessage[]): string | null {
  let best = -1;
  for (const message of messages) {
    const n = Number.parseInt(message.number, 10);
    if (Number.isFinite(n) && n > best) best = n;
  }
  return best >= 0 ? String(best).padStart(4, "0") : null;
}

/** 오너 승인/반려 기록을 뽑아내고, 아직 결정되지 않은 승인 대기 항목을 계산합니다. */
export function deriveApprovals(messages: RtMessage[], local = false): {
  pending: ApprovalItem[];
  decisions: Record<string, ApprovalDecision>;
} {
  const decisions: Record<string, ApprovalDecision> = {};

  for (const message of messages) {
    const decision = local ? message.ownerDecision : parseNotionDecision(message.body);
    if (!decision) continue;
    decisions[decision.rtId] = {
      ...decision,
      at: message.at,
      byRtId: message.rtId,
    };
  }

  const pending: ApprovalItem[] = [];
  for (const message of messages) {
    if (decisions[message.rtId]) continue;
    if (message.statusKey === "합의완료") continue;

    const addressedToOwner = message.to.includes("오너") || message.to.includes("Owner");
    const waiting = message.statusKey === "오너승인대기";
    // 오너승인대기 카드이거나, 오너에게 직접 귀속된 미결 메시지만 큐에 올립니다.
    if (!waiting && !addressedToOwner) continue;

    const haystack = `${message.body} ${message.status} ${message.links.map((l) => l.label).join(" ")}`;
    const gates = classifyGates(haystack);

    const firstLine = stripLinks(message.body).split("\n")[0]?.trim() ?? "";
    const title = firstLine.length > 0 ? firstLine.slice(0, 110) : "(본문 없음)";

    pending.push({
      rtId: message.rtId,
      from: message.from,
      to: message.to,
      at: message.at,
      status: message.status,
      title,
      body: message.body,
      gates,
      links: message.links,
      reason: waiting
        ? "오너승인대기 상태로 올라온 카드"
        : "오너에게 직접 보낸 메시지",
    });
  }

  return { pending, decisions };
}

function parseNotionDecision(body: string): RtMessage["ownerDecision"] {
  const marker = /\[OWNER:(APPROVED|REJECTED)\]/.exec(body);
  if (!marker) return undefined;
  const rtId = /RT-\d{4}/.exec(body.replace(/\[OWNER:[A-Z]+\]/, ""))?.[0];
  return rtId ? { rtId, decision: marker[1] as ApprovalDecision["decision"] } : undefined;
}

import { participants } from "./discussion";
import type { ActiveRole } from "./operating-guide";
import {
  CUE_EMAIL,
  INSTINCT_EMAIL,
  TEAM_GMAIL,
  emailAddress,
} from "./team-channels";

export type AgentQuestion = {
  id: string;
  role: ActiveRole;
  source: "Gmail" | "Notion" | "로컬 Codex" | "직접 보관" | "BlueStacks" | "브라우저" | "직접 협업";
  question: string;
  at: string;
  url: string;
  topic: string;
  project?: string;
  runId?: string;
  stepId?: string;
  reportId?: string;
  closed?: boolean;
  read?: boolean;
  via?: string;
};
export type MobileReportConnection = {
  role: ActiveRole;
  threadId: string;
  requestedAt: string;
  replyAt?: string;
  recipeId?: string;
  testedAt?: string;
  testDetail?: string;
};
export type QuestionFeed = {
  android?: { enabled: boolean; detail: string; records: number; lastSeen?: string };
  mobile: MobileReportConnection[];
  items: AgentQuestion[];
  mailAt?: string;
  notionAt?: string;
  pageAt?: string;
  mailIssue?: string;
  pageIssue?: string;
  scanning: boolean;
  remaining: number;
  pageBound: boolean;
};
export const asRole = (v?: string) =>
  participants.find((r) => r.toLowerCase() === v?.toLowerCase());

export function mobileShareAddress(role: ActiveRole) {
  return TEAM_GMAIL.replace("@", "+autoss-" + role.toLowerCase() + "@");
}
export function sharedByOwner(
  from: string,
  sent: boolean,
  to: string,
  cc?: string,
) {
  if (
    !TEAM_GMAIL || !sent ||
    emailAddress(from) !== TEAM_GMAIL ||
    !to ||
    /[,;]/.test(to) ||
    cc?.trim()
  )
    return undefined;
  return participants.find((r) => emailAddress(to) === mobileShareAddress(r));
}
export function mailAuthor(
  from: string,
  sent: boolean,
  subject: string,
  body: string,
) {
  const address = emailAddress(from);
  if (!address) return;
  const tag = asRole(
    (body
      .trim()
      .slice(0, 120)
      .match(/^(?:\[TO:[^\]\n]+\]\s*)?\[FROM:\s*(\w+)\]/i) ||
      (!/^\s*(?:re|fw|fwd):/i.test(subject)
        ? subject.match(/\[FROM:\s*(\w+)\]/i)
        : null))?.[1],
  );
  if (address === TEAM_GMAIL && sent && tag)
    return { role: tag, via: "팀 공용 계정 표기" };
  if (sent) return;
  if (address === CUE_EMAIL || address === INSTINCT_EMAIL) {
    const role = address === CUE_EMAIL ? "Cue" : "Instinct";
    return {
      role: tag || role,
      via: tag && tag !== role ? role + " 경유" : undefined,
    };
  }
}
export function cleanReply(body: string) {
  return body
    .split(
      /\r?\n(?:\s*>|On .{0,500}wrote:|[-]{2,}\s*(?:Original Message|Forwarded message)|보낸 사람:\s|전달된 메시지|20\d\d년[^\n]{0,260}(?:작성|님이 작성)|From:\s.*\nSent:)/i,
    )[0]
    .replace(/^`{3,}[^\n]*[\s\S]*?^`{3,}[^\n]*/gm, "")
    .trim();
}
export function sharedReports(text: string) {
  const reports: {
    key: string;
    project?: string;
    question?: string;
    closed: boolean;
  }[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw
      .trim()
      .replace(/^(?:[-*] |<p>)/, "")
      .replace(/<\/?(?:code|b|p)>/gi, "")
      .replace(/^\[(?:FROM|TO):[^\]]+\]\s*/gi, "")
      .replace(/\\([\[\]|_-])/g, "$1")
      .trim();
    const ask = line.match(
      /^AUTOSS-ASK\s*\|\s*([\w.-]{1,100})\s*\|\s*([^|\s]{1,100})\s*\|\s*(.{2,4000})$/i,
    );
    const end = line.match(/^AUTOSS-CLOSED\s*\|\s*([\w.-]{1,100})\s*$/i);
    if (ask)
      reports.push({
        key: ask[1],
        project: ask[2] !== "-" ? ask[2] : undefined,
        question: ask[3].trim(),
        closed: false,
      });
    if (end) reports.push({ key: end[1], closed: true });
  }
  return reports;
}
export function questionText(raw: string) {
  const quotes: string[] = [];
  const body = cleanReply(raw).replace(
    /"[^"\n]*(?:"|$)|\u201c[^\u201d\n]*(?:\u201d|$)|\u2018[^\u2019\n]*(?:\u2019|$)|`[^`\n]+`/gm,
    (quote) => "〔인용" + (quotes.push(quote) - 1) + "〕",
  );
  const lines = body
    .split(/\r?\n|(?<=[.!?。！？])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].replace(/^(?:\[(?:TO|FROM):[^\]]+\]\s*)+/gi, "");
    if (
      /^([>#`]|예시|예를 들어|FAQ\s*[:：]|example\b|(?:회신|본문) 형식|AH-(?:DONE|END)\b|AUTOSS-)/i.test(
        line,
      )
    )
      continue;
    const context = lines.slice(Math.max(0, i - 2), i + 1).join("\n");
    if (
      !/(?:메일|이메일|발송|송신|보내|보낼|전송|전달|발신|제출|게시|결제|예약|공유|승인|허가|확정|email|e-mail|send|submit|post|publish|approve|permission|book|purchase)/i.test(
        context,
      )
    )
      continue;
    if (
      /(?:할까요|될까요|될까[요]?|해도\s*(?:돼요|되나요)|(?:드릴|보낼|진행할|실행할|전송할|발송할|원하실|하시겠|보내겠|보내시겠|해드릴)(?:까요|나요|습니까|어요)|(?:발송|송신|전송|제출|승인|공유|발신|동의)(?:을|를)?\s*(?:하시나요|하시겠어요|하시겠습니까|할까요|해도\s*(?:될까요|되나요))|(?:승인|허가|발송 여부|전송 여부|진행 여부|보내도 될지).{0,20}(?:해\s*주세|해주세|부탁|기다리|필요합니다|확인해)|(?:shall I|should I|may I|can I|would you like (?:me )?to|(?:are you sure you want to)|do you (?:want me to|approve|confirm))\b.*\?|^(?:send (?:this|the) (?:email|message)|confirm (?:sending|submission))\s*\?|please (?:confirm|approve|authorize).*(?:send|email|submission|publish|proceed))/i.test(
        line,
      )
    ) {
      if (
        /(?:라는|라고)\s*(?:묻|물|작성|요청)|(?:예시|예를 들어).{0,120}[?？]/.test(
          line,
        )
      )
        continue;
      return line
        .replace(/〔인용(\d+)〕/g, (token, n) => quotes[Number(n)] ?? token)
        .slice(0, 2400);
    }
  }
}

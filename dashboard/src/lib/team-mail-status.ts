import { CUE_EMAIL, INSTINCT_EMAIL, TEAM_GMAIL, emailAddress } from "./team-channels";
import type { Delivery } from "./team-inbox";
import type { AgentKey, TeamMail } from "./types";

function replyStatus(mail: TeamMail, role: AgentKey) {
  const sender = emailAddress(mail.from ?? "");
  if (sender === TEAM_GMAIL) {
    const claimedRole = `[from:${role.toLowerCase()}]`;
    const headers = `${mail.subject ?? ""} ${(mail.snippet ?? "").slice(0, 160)}`.toLowerCase();
    if (headers.includes(claimedRole)) return "공용 계정 회신";
  }
  if (mail.sent === true) return undefined;
  if (sender === CUE_EMAIL) return role === "Cue" ? "회신 도착" : "Cue 회신";
  if (sender === INSTINCT_EMAIL && role === "Instinct") return "회신 도착";
}

export function deliveryStatus(delivery: Delivery) {
  switch (delivery.state) {
    case "sent": return "회신 대기";
    case "sending": return "발송 확인 중";
    case "failed": return "실패";
    case "uncertain": return "발송 확인 필요";
  }
}

export function latestTeamMail(items: TeamMail[], delivery: Delivery | undefined, role: AgentKey) {
  const ordered = [...items].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  const latest = ordered[0];
  if (!latest) return undefined;
  if (!delivery) {
    const hasReply = ordered.some((mail) => {
      const status = replyStatus(mail, role);
      return status === "공용 계정 회신" || (Boolean(status) && /^re:\s*/i.test(mail.subject));
    });
    return { latest, status: hasReply ? "팀 회신 기록" : ordered.some((mail) => mail.inboxAgent || mail.dotInbox) ? "Gmail 접수" : "팀 메일" };
  }
  if (delivery.state !== "sent") return { latest, status: deliveryStatus(delivery) };

  const original = ordered.find((mail) => mail.id === delivery.messageId);
  const sentAt = Date.parse(original?.at ?? delivery.at);
  const replies = ordered
    .filter((mail) => mail.id !== delivery.messageId && Date.parse(mail.at) > sentAt)
    .map((mail) => replyStatus(mail, role));
  const status = ["회신 도착", "공용 계정 회신", "Cue 회신"].find((value) => replies.some((reply) => reply === value));
  return { latest, status: status ?? deliveryStatus(delivery) };
}

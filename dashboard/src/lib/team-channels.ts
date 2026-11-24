import type { AgentKey } from "./types";

export const CUE_EMAIL = "lago366@bot.cue.im";
export const INSTINCT_EMAIL = "wdnkni@mail.instinct.com";
export const TEAM_GMAIL = "him55710@gmail.com";
export const TEAM_INBOX_AGENTS = ["Dot", "Pickle"] as const;
const POKE_TELEGRAM_USERNAME = "interaction_poke_bot";

export function emailAddress(value: string) {
  const bracketed = value.match(/<([^<>\s]+)>\s*$/)?.[1];
  return (bracketed ?? value.trim().split(/\s+/).at(-1) ?? "").toLowerCase();
}

type TeamChannel = {
  agent: Exclude<AgentKey, "Muse">;
  platform: string;
  route: string;
  url?: string;
};

export const TEAM_CHANNELS: TeamChannel[] = [
  { agent: "Cue", platform: "앱", route: "Cue 전용 메일", url: "https://cue.im/" },
  { agent: "Pickle", platform: "앱", route: "팀 Gmail 받은편지함 · [TO:Pickle]", url: "https://www.pickle.com/" },
  { agent: "Vooy", platform: "앱 · Recipe Studio", route: "Notion MCP · Cue 경유 팀 메일", url: "https://app.vooy.com/ko/recipes/store" },
  { agent: "Dot", platform: "ChatGPT Dot", route: "공모전 협업 메일 · Dot의 기존 Gmail 자동 점검", url: "https://chatgpt.com/" },
  { agent: "Instinct", platform: "WhatsApp", route: "Instinct 전용 메일 · 이메일 회신", url: "https://web.whatsapp.com/" },
  { agent: "Poke", platform: "Telegram", route: "Telegram 초안 · Cue → Pickle 메일 중계", url: `https://t.me/${POKE_TELEGRAM_USERNAME}` },
];

export function pokeTelegramDraftUrl(message: string) {
  const text = encodeURIComponent(message.toWellFormed());
  return `tg://resolve?domain=${POKE_TELEGRAM_USERNAME}&text=${text}`;
}

export function usesTeamInbox(agent: AgentKey) {
  return TEAM_INBOX_AGENTS.some((name) => name === agent);
}

export function teamMailRoute(agent: AgentKey, viaCue = false) {
  const teamInbox = usesTeamInbox(agent) && !viaCue;
  const direct = agent === "Cue" || agent === "Instinct" || teamInbox;
  return {
    recipient: teamInbox ? TEAM_GMAIL : agent === "Instinct" ? INSTINCT_EMAIL : CUE_EMAIL,
    subjectPrefix: `[에이전트-허브][TO:${direct ? agent : "Cue"}]${direct ? "" : ` ${agent} 전달 요청`}`,
    handoff: direct ? "" : `Cue, 아래 요청을 ${agent}의 기존 팀 경로로 전달하고 이 스레드에 회신해 주세요.`,
  };
}

export function teamMailUrl(agent: string, message = "", priority = "보통"): string | undefined {
  const channel = TEAM_CHANNELS.find((item) => item.agent === agent);
  if (!channel) return undefined;

  const route = teamMailRoute(channel.agent);
  const body = [
    route.handoff,
    message.trim(),
    priority !== "보통" ? `우선순위: ${priority}` : "",
  ].filter(Boolean).join("\n\n");

  const url = new URL("https://mail.google.com/mail/u/");
  url.search = new URLSearchParams({
    authuser: TEAM_GMAIL,
    view: "cm",
    fs: "1",
    to: route.recipient,
    su: route.handoff ? route.subjectPrefix : `${route.subjectPrefix} ${channel.agent} 협업 요청`,
    body,
  }).toString();
  return url.href;
}

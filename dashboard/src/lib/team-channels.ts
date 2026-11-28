import type { AgentKey } from "./types";

const portable = process.env.NEXT_PUBLIC_AUTOSS_PORTABLE === "1";
export const CUE_EMAIL = process.env.NEXT_PUBLIC_AUTOSS_CUE_EMAIL || (portable ? "" : "lago366@bot.cue.im");
export const INSTINCT_EMAIL = process.env.NEXT_PUBLIC_AUTOSS_INSTINCT_EMAIL || (portable ? "" : "wdnkni@mail.instinct.com");
export const TEAM_GMAIL = process.env.NEXT_PUBLIC_AUTOSS_TEAM_EMAIL || (portable ? "" : "him55710@gmail.com");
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
  { agent: "Cue", platform: "Cue · Lago", route: "선택한 인증 웹훅 또는 실제 Android 앱 · 프로젝트 배정·종합 · 결과 메일", url: "https://cue.im/" },
  { agent: "Pickle", platform: "앱", route: "실제 Android 앱 대화 · 프로젝트 회신 · 팀 Gmail", url: "https://www.pickle.com/" },
  { agent: "Vooy", platform: "앱 · Recipe Studio", route: "실제 Android 앱 대화 · 프로젝트 회신 · Recipe Studio", url: "https://app.vooy.com/ko/recipes/store" },
  { agent: "Dot", platform: "ChatGPT Dot", route: "기존 개인 Dot 웹 대화 · ego 또는 지정한 브라우저 연결 · 팀 Gmail", url: "https://chatgpt.com/" },
  { agent: "Instinct", platform: "WhatsApp", route: "실제 WhatsApp 대화 · ego 또는 지정한 브라우저 연결 · 전용 메일", url: "https://web.whatsapp.com/" },
  { agent: "Poke", platform: "Telegram", route: "V2 API 직접 요청 · 새 프로젝트의 Notion 결과·확인 질문 · Telegram", url: `https://t.me/${POKE_TELEGRAM_USERNAME}` },
];

export function pokeTelegramDraftUrl(message: string) {
  const text = encodeURIComponent(message.toWellFormed());
  return `tg://resolve?domain=${POKE_TELEGRAM_USERNAME}&text=${text}`;
}

export function instinctDraftUrl(chatUrl: string | undefined, message: string) {
  const phone = chatUrl?.match(/^https:\/\/web\.whatsapp\.com\/send\?phone=([1-9]\d{6,14})$/)?.[1];
  if (!phone || !message.trim()) return undefined;
  const url = new URL("https://web.whatsapp.com/send");
  url.searchParams.set("phone", phone);
  url.searchParams.set("text", message.trim());
  return url.href;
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
  if (!TEAM_GMAIL || !route.recipient) return undefined;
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

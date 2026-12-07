import type { StudioBuiltin } from "./studio-contract";

export const studioProviderSetup: Record<StudioBuiltin, { url: string; portrait: string; instruction: string }> = {
  Cue: {
    url: "https://cue.im/", portrait: "cue.png",
    instruction: "Cue 계정을 만든 뒤 Windows 앱의 에이전트 대화를 PC Hub에 연결하세요.",
  },
  Pickle: {
    url: "https://www.pickle.com/", portrait: "pickle.png",
    instruction: "공식 앱에 가입한 뒤 PC Hub에 로그인된 Android 대화를 연결하세요.",
  },
  Vooy: {
    url: "https://vooy.com/ko", portrait: "vooy.png",
    instruction: "공식 앱에서 계정을 만든 뒤 PC Hub에 로그인된 Android 대화를 연결하세요.",
  },
  Dot: {
    url: "https://chatgpt.com/auth/login", portrait: "dot.png",
    instruction: "ChatGPT에 가입하거나 로그인한 뒤 사용할 Dot 대화를 PC Hub에서 지정하세요.",
  },
  Instinct: {
    url: "https://instinct.com/", portrait: "instinct.ico",
    instruction: "공식 사이트에서 계정 이용 자격을 확인하세요. 계정을 사용할 수 있으면 Instinct WhatsApp 대화를 PC Hub에 연결하세요.",
  },
  Poke: {
    url: "https://poke.com/", portrait: "poke.png",
    instruction: "Poke에 가입한 뒤 자기 API 키와 Poke 1:1 Telegram 대화를 PC Hub에 연결하세요.",
  },
};

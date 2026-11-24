import { Parser } from "htmlparser2";
import { questionText } from "./agent-questions";

export const androidApps = { Cue: "ai.manus.agents", Vooy: "com.vooy.mobile" } as const;
export type AndroidRole = keyof typeof androidApps;

// Only visible message text is collected. Authentication screens and text being composed are excluded.
export function visibleConversation(xml: string, role: AndroidRole) {
  const pkg = androidApps[role];
  const sections: boolean[] = [];
  const messages: string[] = [];
  const questions = new Set<string>();
  let composer = false, protectedScreen = false, title = "";
  const parser = new Parser({
    onopentag(tag, a) {
      const id = (a["resource-id"] || "").split("/").at(-1) || "";
      const inMessages = !!sections.at(-1) || a.scrollable === "true" || /message.?list|chat.?list/i.test(id);
      sections.push(inMessages);
      if (tag !== "node" || a.package !== pkg || a["visible-to-user"] === "false") return;
      if (a.password === "true" || /password|otp_input|verification_code|sign_in_button|login_email|auth_email/i.test(id)) protectedScreen = true;
      const editable = /EditText|TextField/.test(a.class || "") || /message.?input|chat.?input|composer/i.test(id);
      composer ||= editable;
      if (editable) return;
      const text = (a.text || a["content-desc"] || "").trim();
      if (/^(?:Sign in(?:\s|$)|Log in(?:\s|$)|Continue with (?:Apple|Google)|로그인(?:하기|$)|비밀번호 입력|인증번호 입력|구글로 로그인|Apple로 로그인)/i.test(text)) protectedScreen = true;
      if (text && /toolbar_title|conversation_title|chat_title/i.test(id)) title = text.slice(0,100);
      if (!text || /Button|ImageButton/.test(a.class || "") || text.length > 24000) return;
      if (/^(?:\d{1,2}:\d{2}(?:\s*[AP]M)?|보내기|전송|복사|다시 시도|Send|Copy|Today|오늘|어제)$/i.test(text)) return;
      const ask = questionText(text);
      if (ask && !/user.?message|outgoing|sent.?message/i.test(id)) questions.add(ask);
      if (inMessages || ask || /message.?text|chat.?bubble|message.?body/i.test(id))
        if (messages.at(-1) !== text) messages.push(text);
    },
    onclosetag() { sections.pop(); },
  }, { xmlMode: true });
  parser.end(xml);
  if (protectedScreen || (!composer && !questions.size) || !messages.length) return;
  return { title: title || role + " 대화", body: messages.join("\n\n").slice(0,100000), questions: [...questions] };
}

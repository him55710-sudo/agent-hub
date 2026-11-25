import { callConnectedApp } from "./codex-apps";
import { fetchDocument } from "./notion-reader";
import type { AgentKey } from "./types";

const runtime = globalThis as typeof globalThis & { hubNotionMailLinks?: Map<string, Promise<boolean>> };

export function linkMailToNotionTask(pageId: string, threadId: string, agent: AgentKey): Promise<boolean> {
  const ongoing = runtime.hubNotionMailLinks ??= new Map();
  const key = pageId + "/" + threadId;
  const previous = ongoing.get(key);
  if (previous) return previous;

  const link = "https://mail.google.com/mail/u/0/#all/" + threadId;
  const attempt = (async () => {
    const document = await fetchDocument(pageId);
    if (document.markdown.includes(link)) return true;
    if (document.truncated) throw new Error("Notion 원문 전체를 확인하지 못해 링크를 추가하지 않았습니다.");
    await callConnectedApp("notion.notion-update-page", {
      page_id: pageId,
      command: "insert_content",
      position: { type: "end" },
      content: "- [" + agent + " 협업 Gmail 스레드](" + link + ")",
    });
    return false;
  })().finally(() => ongoing.delete(key));
  ongoing.set(key, attempt);
  return attempt;
}

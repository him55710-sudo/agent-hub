import { NextResponse } from "next/server";
import { AGENTS } from "@/lib/agents";
import { MAX_ITEMS, TEAM_NOTION_HUB } from "@/lib/constants";
import { getConfig } from "@/lib/env";
import { normalizeText, jsonError } from "@/lib/http";
import { checkCodex, runCodexJob } from "@/lib/local-codex";
import { deliveries, deliver, knownThread, mailStatus, readMailThread, sealedMail, syncMailbox } from "@/lib/team-inbox";
import { readTeamFeed, TEAM_NOTION_PAGE } from "@/lib/team-feed";
import { fetchDocument } from "@/lib/notion-reader";
import { linkMailToNotionTask } from "@/lib/notion-mail-link";

export const dynamic = "force-dynamic";
export async function GET(req: Request) {
  const dir = getConfig().localDir;
  if (!dir) return jsonError("local_only","Windows Agent Hub에서 열어 주세요.",404);
  const params = new URL(req.url).searchParams;
  try {
    const thread = params.get("thread");
    const privateMail = sealedMail(dir);
    if (thread && privateMail.threads.has(thread)) return jsonError("sealed", "개표 후 이 회신을 볼 수 있습니다.", 409);
    if (thread) return NextResponse.json({ ok: true, messages: await readMailThread(dir,thread) });
    const page = params.get("page");
    if (page) {
      const feed = readTeamFeed(dir);
      const id = page.replaceAll("-","").toLowerCase();
      const urls = [TEAM_NOTION_PAGE, TEAM_NOTION_HUB, ...(feed.tasks.map(t => t.url)), ...(feed.document?.markdown.match(/https:\/\/(?:[\w-]+\.)?notion\.(?:so|com)\/[^\s<>"\])]+/gi) ?? [])];
      if (!/^[a-f0-9]{32}$/.test(id) || !urls.some(url => url.replaceAll("-","").toLowerCase().includes(id))) return jsonError("unknown_page","팀 문서 목록에서 선택해 주세요.",404);
      return NextResponse.json({ ok: true, document: await fetchDocument(id) });
    }
    syncMailbox(dir);
    return NextResponse.json({ ok:true, deliveries: deliveries(dir).filter(delivery => !privateMail.ids.has(delivery.id)), mail:mailStatus() });
  } catch(e) { return jsonError("read_failed",e instanceof Error ? e.message : "팀 기록을 열 수 없습니다.",502); }
}

export async function POST(req: Request) {
  const dir = getConfig().localDir;
  if (!dir) return jsonError("local_only","Windows Agent Hub에서 열어 주세요.",404);
  const input = await req.json().catch(() => null);
  try {
    const privateMail = sealedMail(dir);
    if (typeof input?.threadId === "string" && privateMail.threads.has(input.threadId))
      return jsonError("sealed", "개표 후 이 회신을 볼 수 있습니다.", 409);
    if (input?.action === "linkNotionTask") {
      const origin = "http://127.0.0.1:" + (process.env.AGENT_HUB_LOCAL_PORT ?? "39217");
      if (req.headers.get("origin") !== origin) return jsonError("invalid_origin","Agent Hub 화면에서 요청해 주세요.",403);
      const threadId = typeof input.threadId === "string" ? input.threadId : "";
      if (!/^[a-f0-9]{16,32}$/i.test(threadId)) return jsonError("unknown_thread","팀 Gmail 스레드를 선택해 주세요.",404);
      const thread = knownThread(dir,threadId);
      if (!thread) return jsonError("unknown_thread","팀 Gmail 스레드를 선택해 주세요.",404);
      const task = readTeamFeed(dir).tasks.find(({ url }) => url === input.taskUrl);
      const pageId = task && new URL(task.url).pathname.match(/([a-f0-9]{32}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})\/?$/i)?.[1];
      if (!task || !pageId) return jsonError("unknown_task","팀 Notion 작업 목록에서 선택해 주세요.",404);
      const alreadyLinked = await linkMailToNotionTask(pageId.replaceAll("-","").toLowerCase(),threadId,thread.role);
      return NextResponse.json({ ok: true, alreadyLinked, url: task.url, title: task.title });
    }
    const body = normalizeText(input?.message,MAX_ITEMS.dispatchMessage);
    if (!body) return jsonError("empty","요청을 작성해 주세요.",400);
    if (input.action === "route") {
      const connection = await checkCodex();
      if (!connection.ready || !connection.executable) return jsonError("quota", connection.detail,409);
      const roster = AGENTS.map(a => a.key + " = " + a.role + " (" + a.output + ")").join("\n");
      const result = await runCodexJob(connection.executable, "Cue", "아래 팀 중 요청의 핵심 업무를 맡길 단 한 명을 고르세요. 요청 자체는 수행하지 마세요. 반환 형식은 담당자의 영문 이름 하나입니다.\n" + roster + "\n참고 자료 (분류할 요청):\n" + JSON.stringify(body));
      const role = AGENTS.find(a => new RegExp("^\\s*[*\x60\\s]*(?:" + a.key + ")[*.\x60\\s]*$", "i").test(result));
      if (!role) return jsonError("route_failed", "담당자를 결정하지 못했습니다. 이름을 선택해 맡겨 주세요.",422);
      return NextResponse.json({ ok:true, role:role.key });
    }
    const role = AGENTS.find(a => a.key === input.role);
    if (input.action !== "send" || !role || typeof input.id !== "string" || !/^[a-f0-9-]{36}$/i.test(input.id)) return jsonError("bad_request","보낼 담당자와 요청을 확인해 주세요.",400);
    if (privateMail.ids.has(input.id)) return jsonError("sealed", "진행 중인 비공개 투표 요청입니다.", 409);
    const delivery = await deliver(dir,input.id,role.key,body,normalizeText(input.topic,100) || body.split("\n")[0].slice(0,65),normalizeText(input.threadId,64) || undefined);
    return NextResponse.json({ ok:delivery.state === "sent", delivery, error:delivery.detail },{ status:delivery.state === "sent" ? 200 : 409 });
  } catch(e) { return jsonError("workspace_failed",e instanceof Error ? e.message : "처리를 완료하지 못했습니다.",502); }
}

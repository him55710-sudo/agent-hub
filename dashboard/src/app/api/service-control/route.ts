import { NextResponse } from "next/server";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { getConfig } from "@/lib/env";
import { jsonError } from "@/lib/http";
import { deliver, deliveries } from "@/lib/team-inbox";
import { writeTeamJson } from "@/lib/team-feed";
import { callConnectedApp } from "@/lib/codex-apps";
import { pokeReady } from "@/lib/poke";
import { androidJobs } from "@/lib/android-bridge";
import { serviceSetup } from "@/lib/service-setup";

export const dynamic = "force-dynamic";
type Evidence = {
  role: string;
  level: string;
  detail: string;
  url?: string;
  at?: string;
};
type State = {
  pageId?: string;
  evidence: Evidence[];
  requests: {
    id: string;
    message: string;
    at: string;
    notion?: boolean;
    threadId?: string;
    state: string;
    issue?: string;
  }[];
};
function read(dir: string): State {
  try {
    return JSON.parse(readFileSync(join(dir, "service-control.json"), "utf8"));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT")
      return { evidence: [], requests: [] };
    throw e;
  }
}
export function GET(request: Request) {
  const dir = getConfig().localDir;
  if (!dir) return jsonError("local", "이 PC의 허브에서 사용하세요.", 404);
  if (new URL(request.url).searchParams.get("view") === "setup") {
    try {
      return NextResponse.json({ agents: serviceSetup(dir) }, { headers: { "Cache-Control": "no-store" } });
    } catch { return jsonError("setup", "에이전트 연결 상태를 갱신하지 못했습니다.", 503); }
  }
  const state = read(dir);
  for (const role of ["Cue", "Pickle", "Vooy"] as const) {
    const job = androidJobs(dir).filter(j => j.role === role && j.state === "reply" && j.reply && j.device).at(-1);
    if (!job) continue;
    const evidence: Evidence = { role, level: "실제 Android 앱 요청·답변 확인", detail: `${job.device!.package}에서 요청 ID ${job.id}가 포함된 실제 답변을 받았습니다. 대화창에서 원문과 Notion 기록 상태를 확인할 수 있습니다.`, at: job.replyAt, url: `#agent/${role}/channels` };
    const index = state.evidence.findIndex(e => e.role === role);
    if (index >= 0) state.evidence[index] = evidence;
    else state.evidence.push(evidence);
  }
  return NextResponse.json({
    ...state,
    pokeConfigured: pokeReady(),
    deliveries: deliveries(dir)
      .filter((d) => d.role === "Cue")
      .slice(-30)
      .reverse(),
  });
}
export async function POST(req: Request) {
  const dir = getConfig().localDir;
  if (
    !dir ||
    req.headers.get("origin") !==
      `http://127.0.0.1:${process.env.AGENT_HUB_LOCAL_PORT ?? "39217"}`
  )
    return jsonError("origin", "허브 화면에서 사용하세요.", 403);
  const input = await req.json().catch(() => null);
  if (
    input?.action !== "cue" ||
    typeof input.id !== "string" ||
    !/^[a-f\d-]{36}$/i.test(input.id) ||
    typeof input.message !== "string" ||
    !input.message.trim() ||
    input.message.length > 6000
  )
    return jsonError("message", "Cue에 맡길 내용을 입력하세요.", 400);
  try {
    const state = read(dir),
      prior = state.requests.find((r) => r.id === input.id);
    if (prior && prior.message !== input.message.trim())
      throw Error("이미 다른 요청에 사용한 식별자입니다.");
    const body = [
      "오너가 실제 Cue에게 맡기는 업무입니다.",
      input.message.trim(),
      "실제 다섯 서비스의 지원 채널로 역할을 배정하고 Notion에 실제 실행 주체와 요청·수신·수행·검수 증거를 기록해 주세요.",
      "개발 작업은 Codex 개발 요청으로 구분하고 비공개 him55710-sudo/agent-hub 저장소의 이슈와 브랜치·PR로 인계해 주세요.",
      state.pageId
        ? "운영 기록 https://app.notion.com/p/" +
          state.pageId.replaceAll("-", "")
        : "",
      "확인되지 않은 서비스의 수신이나 완료 상태는 확인 대기로 남겨 주세요.",
    ]
      .filter(Boolean)
      .join("\n\n");
    const result = await deliver(
      dir,
      input.id,
      "Cue",
      body,
      input.message.trim().split("\n")[0].slice(0, 80),
    );
    const request: State["requests"][number] = prior ?? {
      id: input.id,
      message: input.message.trim(),
      at: new Date().toISOString(),
      state: result.state,
      threadId: result.threadId,
    };
    Object.assign(request, { state: result.state, threadId: result.threadId });
    if (!prior) state.requests.push(request);
    writeTeamJson(dir, "service-control.json", state);
    if (state.pageId && result.state === "sent" && !request.notion) {
      const marker = "CUE-REQUEST " + request.id;
      try {
        const page = await callConnectedApp<{ text: string }>("notion.fetch", {
          id: state.pageId,
        });
        if (!page.text.includes(marker))
          await callConnectedApp("notion.notion-update-page", {
            page_id: state.pageId,
            command: "insert_content",
            position: { type: "end" },
            content: `\n\n## ${marker}\n\n오너 → 실제 Cue · 메일 발송 확인 · Cue 회신 대기\n\n${request.message}\n\n[메일 원문](https://mail.google.com/mail/u/0/#all/${result.threadId})`,
          });
        const latest = read(dir),
          item = latest.requests.find((r) => r.id === request.id);
        if (item) item.notion = true;
        writeTeamJson(dir, "service-control.json", latest);
      } catch {
        /* The sent request remains visible and the same ID can retry recording. */
      }
    }
    return NextResponse.json(
      { delivery: result, request },
      { status: result.state === "sent" ? 202 : 409 },
    );
  } catch (e) {
    return jsonError("cue", (e as Error).message, 409);
  }
}

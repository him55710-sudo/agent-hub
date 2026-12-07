import { NextResponse } from "next/server";
import { getConfig } from "@/lib/env";
import { jsonError } from "@/lib/http";
import {
  androidLock,
  androidBusy,
  androidJobs,
  androidDashboardStatus,
  captureAndroid,
  connectAndroid,
  mapAndroidApp,
  readAndroidReply,
  androidReplyInspectionBudget,
  screenshotAndroid,
  sendAndroidMessage,
  setUpAndroidChat,
  submitAndroidMessage,
  useSharedAndroidDevice,
} from "@/lib/android-bridge";
import { AGENTS } from "@/lib/agents";
import type { ActiveRole } from "@/lib/operating-guide";
import { androidNotes, syncAndroidNotes } from "@/lib/android-notion";
import { startAndroidSync } from "@/lib/bluestacks";
import { ContextSendDeferred } from "@/lib/execution-context";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";
function androidRole(value: unknown): ActiveRole | undefined {
  return AGENTS.find(agent => agent.key === value)?.key as ActiveRole | undefined;
}
export async function GET(req: Request) {
  const dir = getConfig().localDir;
  if (!dir) return jsonError("local", "이 PC의 허브에서 열어주세요.", 404);
  try {
    const query = new URL(req.url).searchParams;
    if (query.get("view") === "drain") {
      return NextResponse.json({
        busy: androidBusy() || androidJobs(dir).some(job => job.state === "sending"),
      });
    }
    const selected = query.get("role"), role = androidRole(selected);
    if (selected && !role) return jsonError("role","연결된 앱을 선택하세요.",400);
    if (query.has("screenshot"))
      return new Response(
        new Uint8Array(await androidLock(() => screenshotAndroid(dir),{dir,role})),
        {
          headers: { "Content-Type": "image/png", "Cache-Control": "no-store" },
        },
      );
    startAndroidSync(dir);
    const state = androidDashboardStatus(dir,role);
    return NextResponse.json({ ...state, jobs:role ? state.jobs.filter(job=>job.role===role) : state.jobs,
      notes:androidNotes(dir), busy:role ? androidBusy(dir,role) : androidBusy() });
  } catch (e) {
    return jsonError("android", (e as Error).message, 409);
  }
}
export async function POST(req: Request) {
  const dir = getConfig().localDir;
  if (
    !dir ||
    req.headers.get("origin") !==
      `http://127.0.0.1:${process.env.AGENT_HUB_LOCAL_PORT ?? "39217"}`
  )
    return jsonError("origin", "허브 화면에서 사용하세요.", 403);
  const v = await req.json().catch(() => null);
  try {
    if (!v) return jsonError("input", "요청이 필요합니다.", 400);
    const requestRole = androidRole(v.role);
    if (v.role !== undefined && !requestRole) return jsonError("role","연결된 앱을 선택하세요.",400);
    const role = typeof v.id === "string" && (v.action === "reply" || v.action === "submit")
      ? androidJobs(dir).find(job => job.id === v.id)?.role : requestRole;
    return await androidLock(async () => {
      if (v.action === "connect" && typeof v.serial === "string") {
        if (v.runtime !== undefined && v.runtime !== "desktop" && v.runtime !== "app-player" && v.runtime !== "sdk") return jsonError("runtime","설치된 Android 환경을 선택하세요.",400);
        return NextResponse.json(await connectAndroid(dir, v.serial, v.runtime, role));
      }
      if (v.action === "share-device" && role) {
        useSharedAndroidDevice(dir,role);
        return NextResponse.json({ok:true});
      }
      if (v.action === "capture")
        return NextResponse.json(await captureAndroid(dir, v.open === false ? undefined : role));
      if (v.action === "setup-chat" && (role === "Cue" || role === "Pickle" || role === "Vooy"))
        return NextResponse.json(await setUpAndroidChat(dir, role, v.inspect === true));
      if (v.action === "map" && role && v.app && typeof v.app === "object") {
        await mapAndroidApp(dir, role, v.app);
        return NextResponse.json({ ok: true });
      }
      if (
        v.action === "send" &&
        role &&
        typeof v.id === "string" &&
        /^[a-f0-9-]{36}$/i.test(v.id) &&
        typeof v.body === "string" &&
        v.body.trim() &&
        v.body.length <= 3000
      )
        return NextResponse.json({
          job: await sendAndroidMessage(dir, v.id, role, v.body.trim()),
        });
      if (v.action === "reply" && typeof v.id === "string") {
        const inspection = v.inspect === true && (role === "Cue" || role === "Vooy") ? {
          viewsRead:0,headerFound:false,nonceFound:false,endFound:false,pagesJoined:0,pagesWithoutOverlap:0,ambiguousOverlap:0,olderSwipes:0,newerSwipes:0,
        } : undefined;
        const deadline = inspection ? Date.now() + androidReplyInspectionBudget(role) : Infinity;
        const mayRead = () => !req.signal.aborted && Date.now() < deadline;
        let job: Awaited<ReturnType<typeof readAndroidReply>>;
        try {
          job = await readAndroidReply(dir, v.id, !!inspection, false, mayRead, inspection);
        } catch (error) {
          if (!inspection || req.signal.aborted || !(error instanceof ContextSendDeferred)) throw error;
          const current = androidJobs(dir).find(item => item.id === v.id && item.role === role);
          if (!current) throw error;
          job = current;
        }
        void syncAndroidNotes(dir).catch(() => {});
        return NextResponse.json({ job, inspection, ...(inspection ? { inspectionLimitReached: Date.now() >= deadline } : {}) });
      }
      if (v.action === "submit" && typeof v.id === "string")
        return NextResponse.json({ job: await submitAndroidMessage(dir, v.id) });
      return jsonError("action", "앱과 수행할 작업을 선택하세요.", 400);
    }, {dir,role});
  } catch (e) {
    return jsonError("android", (e as Error).message, 409);
  }
}

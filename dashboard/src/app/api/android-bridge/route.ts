import { NextResponse } from "next/server";
import { getConfig } from "@/lib/env";
import { jsonError } from "@/lib/http";
import {
  androidLock,
  androidBusy,
  androidStatus,
  captureAndroid,
  connectAndroid,
  mapAndroidApp,
  readAndroidReply,
  screenshotAndroid,
  sendAndroidMessage,
  submitAndroidMessage,
} from "@/lib/android-bridge";
import { AGENTS } from "@/lib/agents";
import type { ActiveRole } from "@/lib/operating-guide";
import { androidNotes, syncAndroidNotes } from "@/lib/android-notion";
import { startAndroidSync } from "@/lib/bluestacks";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export async function GET(req: Request) {
  const dir = getConfig().localDir;
  if (!dir) return jsonError("local", "이 PC의 허브에서 열어주세요.", 404);
  try {
    if (new URL(req.url).searchParams.has("screenshot"))
      return new Response(
        new Uint8Array(await androidLock(() => screenshotAndroid(dir))),
        {
          headers: { "Content-Type": "image/png", "Cache-Control": "no-store" },
        },
      );
    startAndroidSync(dir);
    return NextResponse.json({ ...await androidStatus(dir), notes: androidNotes(dir), busy: androidBusy() });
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
    const role = AGENTS.find((a) => a.key === v.role)?.key as
      | ActiveRole
      | undefined;
    return await androidLock(async () => {
      if (v.action === "connect" && typeof v.serial === "string") {
        if (v.runtime !== undefined && v.runtime !== "desktop" && v.runtime !== "app-player") return jsonError("runtime","설치된 Android 환경을 선택하세요.",400);
        return NextResponse.json(await connectAndroid(dir, v.serial, v.runtime));
      }
      if (v.action === "capture")
        return NextResponse.json(await captureAndroid(dir, role));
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
        const job = await readAndroidReply(dir, v.id);
        void syncAndroidNotes(dir).catch(() => {});
        return NextResponse.json({ job });
      }
      if (v.action === "submit" && typeof v.id === "string")
        return NextResponse.json({ job: await submitAndroidMessage(dir, v.id) });
      return jsonError("action", "앱과 수행할 작업을 선택하세요.", 400);
    });
  } catch (e) {
    return jsonError("android", (e as Error).message, 409);
  }
}

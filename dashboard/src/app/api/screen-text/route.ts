import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { NextResponse } from "next/server";
import { getConfig } from "@/lib/env";
import { jsonError } from "@/lib/http";

export const runtime = "nodejs";
const execute = promisify(execFile);
const maxImage = 12 * 1024 * 1024;
class TooLarge extends Error {}

async function bytes(stream: ReadableStream<Uint8Array> | null, limit: number) {
  if (!stream) throw Error("empty");
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > limit) {
        await reader.cancel();
        throw new TooLarge();
      }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  return Buffer.concat(chunks, length);
}

async function deviceScreen() {
  const response = await fetch("http://127.0.0.1:8100/screenshot", {
    redirect: "error", cache: "no-store", signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw Error("device");
  const body = await bytes(response.body, Math.ceil(maxImage * 4 / 3) + 65536);
  const data = JSON.parse(body.toString("utf8"));
  if (typeof data.value !== "string" || !data.value) throw Error("device");
  return Buffer.from(data.value, "base64");
}

export async function POST(req: Request) {
  if (!getConfig().localDir || process.platform !== "win32")
    return jsonError("local", "Windows에 설치된 autoss에서 열어 주세요.", 404);
  if (req.headers.get("origin") !== "http://127.0.0.1:" + (process.env.AGENT_HUB_LOCAL_PORT ?? "39217"))
    return jsonError("origin", "autoss에서 다시 열어 주세요.", 403);
  const device = new URL(req.url).searchParams.get("source") === "device";
  let image: Buffer;
  try {
    image = device ? await deviceScreen() : await bytes(req.body, maxImage);
    if (image.length > maxImage) throw new TooLarge();
  } catch (e) {
    if (e instanceof TooLarge) return jsonError("size", "12MB 이하의 화면 한 장을 선택해 주세요.", 413);
    return device
      ? jsonError("device", "기기 화면에 연결할 수 없습니다. USB 연결과 WebDriverAgent의 로컬 8100번 포트 전달을 확인하거나 스크린샷을 선택하세요.", 503)
      : jsonError("image", "이미지를 다시 선택해 주세요.", 400);
  }
  let folder: string | undefined;
  try {
    folder = await mkdtemp(join(tmpdir(), "autoss-screen-"));
    const file = join(folder, "screen");
    await writeFile(file, image);
    const { stdout } = await execute("powershell.exe", [
      "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass",
      "-File", resolve(process.cwd(), "../scripts/windows/Read-ScreenText.ps1"), file,
    ], { timeout: 30000, windowsHide: true, encoding: "utf8", maxBuffer: 1024 * 1024 });
    if (!stdout.trim()) return jsonError("empty", "글자를 찾지 못했습니다. 질문이 크게 보이는 이미지를 선택하거나 직접 입력하세요.", 422);
    return NextResponse.json({ text: stdout.trim() }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return jsonError("recognition", "글자를 읽지 못했습니다. PNG·JPEG 스크린샷을 선택하거나 질문을 직접 입력하세요.", 422);
  } finally {
    if (folder) await rm(folder, { recursive: true, force: true });
  }
}

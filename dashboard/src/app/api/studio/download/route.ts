import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { NextRequest } from "next/server";
import { studioFailure, studioOwner } from "@/lib/studio-http";
import { StudioError } from "@/lib/studio-store";
import { studioDownload } from "@/lib/studio-download";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const assets = {
  hub: { name: "autoss-hub-windows.zip", type: "application/zip" },
  guide: { name: "AUTOSS-SETUP.md", type: "text/markdown; charset=utf-8" },
  "runner-kit": { name: "autoss-runner-windows.zip", type: "application/zip" },
} as const;

export async function GET(request: NextRequest) {
  try {
    await studioOwner(request);
    const key = request.nextUrl.searchParams.get("file");
    if (key !== "hub" && key !== "guide" && key !== "runner-kit") throw new StudioError("내려받을 설치 파일을 선택해 주세요.", 404);
    const asset = assets[key];
    const bytes = await readFile(resolve(process.cwd(), "public/downloads", asset.name));
    return studioDownload(new Uint8Array(bytes), asset.name, asset.type);
  } catch (error) { return studioFailure(error); }
}

import { readFile, realpath } from "node:fs/promises";
import { join, basename, relative, isAbsolute } from "node:path";
import { getConfig } from "@/lib/env";
import { readRuns } from "@/lib/project-store";

export const dynamic = "force-dynamic";
export async function GET(req: Request) {
  const dir = getConfig().localDir;
  if (!dir) return new Response(null, { status: 404 });
  const q = new URL(req.url).searchParams;
  const run = readRuns(dir).find((r) => r.id === q.get("run")),
    code = run?.council?.code,
    file = q.get("file");
  if (
    !run ||
    !code ||
    code.state !== "done" ||
    !file ||
    !code.files?.includes(file)
  )
    return new Response(null, { status: 404 });
  try {
    const base = await realpath(
      join(dir, "kirio-work", run.id, code.id, "artifacts"),
    );
    const path = await realpath(join(base, file)),
      child = relative(base, path);
    if (!child || child.startsWith("..") || isAbsolute(child))
      return new Response(null, { status: 404 });
    const bytes = await readFile(path);
    return new Response(new Uint8Array(bytes), {
      headers: {
        "Content-Type": "application/octet-stream",
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "no-store",
        "Content-Disposition":
          "attachment; filename*=UTF-8''" + encodeURIComponent(basename(file)),
      },
    });
  } catch {
    return new Response(null, { status: 404 });
  }
}

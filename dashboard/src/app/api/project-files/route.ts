import { sentFiles, getSentFile } from "@/lib/submitted-mail";
import { NextResponse } from "next/server";
import { createHash, randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
  renameSync,
  rmSync,
} from "node:fs";
import { join } from "node:path";
import { getConfig } from "@/lib/env";
import { jsonError } from "@/lib/http";
import { readRuns } from "@/lib/project-engine";
import { readFolders } from "@/lib/project-folders";
import { readTeamFeed } from "@/lib/team-feed";
import { projectChoices } from "@/lib/project-plan";
import { agentFinals, type WorkDetail } from "@/lib/project-library";
export const dynamic = "force-dynamic";
const uuid = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
const safeName = (v: string) =>
  Array.from(v)
    .filter((c) => c.charCodeAt(0) >= 32 && !'/\\:*?"<>|'.includes(c))
    .join("")
    .trim()
    .slice(0, 150) || "작업물";
type Saved = WorkDetail & { hash?: string };
function list(dir: string): Saved[] {
  const root = join(dir, "final-work");
  if (!existsSync(root)) return [];
  return readdirSync(root, { withFileTypes: true })
    .filter(
      (f) =>
        f.isDirectory() &&
        (uuid.test(f.name) ||
          /^saved-[a-f0-9-]{36}$/.test(f.name) ||
          /^mail-[a-f0-9]{64}$/.test(f.name)),
    )
    .map((f) =>
      JSON.parse(readFileSync(join(root, f.name, "record.json"), "utf8")),
    );
}
function store(dir: string, item: Saved, bytes?: Buffer) {
  const root = join(dir, "final-work");
  mkdirSync(root, { recursive: true });
  const destination = join(root, item.id),
    tmp = join(root, ".write-" + randomUUID());
  const prior = () => {
    const prev = JSON.parse(
      readFileSync(join(destination, "record.json"), "utf8"),
    ) as Saved;
    if (
      prev.project !== item.project ||
      prev.hash !== item.hash ||
      prev.runId !== item.runId ||
      prev.stepId !== item.stepId ||
      prev.title !== item.title
    )
      throw Error("다른 파일에 사용된 요청입니다.");
    return prev;
  };
  if (existsSync(destination)) return prior();
  mkdirSync(tmp);
  try {
    if (bytes) writeFileSync(join(tmp, "content"), bytes);
    writeFileSync(join(tmp, "record.json"), JSON.stringify(item));
    try {
      renameSync(tmp, destination);
    } catch (error) {
      if (existsSync(destination)) return prior();
      throw error;
    }
    return item;
  } finally {
    if (existsSync(tmp)) rmSync(tmp, { recursive: true });
  }
}
export async function GET(req: Request) {
  const dir = getConfig().localDir;
  if (!dir) return jsonError("local", "Windows 허브에서 열어 주세요.", 404);
  try {
    const query = new URL(req.url).searchParams,
      runs = readRuns(dir),
      items = [...agentFinals(runs), ...list(dir).map(item=>item.runId ?
        {...item,project:runs.find(run=>run.id===item.runId)?.project || item.project}:item)].sort((a, b) =>
        b.at.localeCompare(a.at),
      );
    if (query.has("search"))
      return NextResponse.json({
        candidates: await sentFiles((query.get("search") || "").slice(0, 120)),
      });
    const id = query.get("id");
    if (!id)
      return NextResponse.json({
        items: items
          .filter(
            (i) => !query.get("project") || i.project === query.get("project"),
          )
          .map(({ text, ...rest }) => {
            const { hash, ...info } = rest as Saved;
            return info;
          }),
      });
    const item = items.find((i) => i.id === id);
    if (!item || item.kind === "link")
      return jsonError("file", "보관된 파일이 없습니다.", 404);
    const name = item.filename || safeName(item.title) + ".md";
    const bytes =
      item.kind === "text"
        ? Buffer.from(item.text || "", "utf8")
        : readFileSync(join(dir, "final-work", item.id, "content"));
    return new Response(new Uint8Array(bytes), {
      headers: {
        "Content-Type": "application/octet-stream",
        "Content-Disposition":
          "attachment; filename*=UTF-8''" +
          encodeURIComponent(name).replace(/'/g, "%27"),
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return jsonError("read", "작업물 보관함을 읽지 못했습니다.", 500);
  }
}
export async function POST(req: Request) {
  const dir = getConfig().localDir;
  if (
    !dir ||
    req.headers.get("origin") !==
      "http://127.0.0.1:" + (process.env.AGENT_HUB_LOCAL_PORT || "39217")
  )
    return jsonError("origin", "Windows 허브에서 열어 주세요.", 403);
  try {
    const limit = 50 * 1024 * 1024;
    if (Number(req.headers.get("content-length")) > limit + 65536)
      return jsonError("size", "파일당 50MB까지 보관할 수 있습니다.", 413);
    const runs = readRuns(dir);
    if (req.headers.get("content-type")?.startsWith("multipart/form-data")) {
      const form = await req.formData(),
        file = form.get("file"),
        id = form.get("id"),
        project = form.get("project"),
        runId = form.get("runId");
      if (
        !(file instanceof File) ||
        !file.size ||
        file.size > limit ||
        typeof id !== "string" ||
        !uuid.test(id) ||
        typeof project !== "string" ||
        ![
          ...projectChoices(readTeamFeed(dir).tasks, readFolders(dir)),
          ...runs.map((r) => ({ id: r.project })),
        ].some((p) => p.id === project)
      )
        return jsonError(
          "input",
          "프로젝트와 50MB 이하 파일을 선택하세요.",
          400,
        );
      const run = runId
        ? runs.find((r) => r.id === runId && r.project === project)
        : undefined;
      if (runId && !run)
        return jsonError("session", "이 프로젝트의 대화를 선택하세요.", 400);
      const bytes = Buffer.from(await file.arrayBuffer()),
        filename = safeName(file.name);
      const record = store(
        dir,
        {
          id,
          project,
          runId: run?.id,
          title: filename,
          filename,
          size: bytes.length,
          kind: "file",
          origin: "owner",
          role: "나",
          at: new Date().toISOString(),
          hash: createHash("sha256").update(bytes).digest("hex"),
        },
        bytes,
      );
      return NextResponse.json({ id: record.id });
    }
    const data = await req.json();
    if (data.action === "gmail") {
      if (
        typeof data.project !== "string" ||
        (!projectChoices(readTeamFeed(dir).tasks, readFolders(dir)).some(
          (p) => p.id === data.project,
        ) &&
          !runs.some((r) => r.project === data.project))
      )
        return jsonError("project", "프로젝트 선택이 필요합니다.", 400);
      const file = (
        await sentFiles(String(data.query || "").slice(0, 120))
      ).find((c) => c.messageId === data.messageId && c.name === data.name);
      if (!file) return jsonError("mail", "보낸 원본을 찾지 못했습니다.", 404);
      const id =
        "mail-" +
        createHash("sha256")
          .update(JSON.stringify([data.project, file.messageId, file.name]))
          .digest("hex");
      if (list(dir).some((item) => item.id === id))
        return NextResponse.json({ id });
      const bytes = await getSentFile(file);
      store(
        dir,
        {
          id,
          project: data.project,
          kind: "file",
          origin: "gmail",
          role: "보낸 메일",
          at: file.at,
          title: file.name,
          filename: safeName(file.name),
          size: file.size,
          hash: createHash("sha256").update(bytes).digest("hex"),
          sourceUrl: "https://mail.google.com/mail/u/0/#all/" + file.threadId,
        },
        bytes,
      );
      return NextResponse.json({ id });
    }
    const run = runs.find((r) => r.id === data.runId),
      step = run?.stages.find((s) => s.id === data.stepId);
    if (!run || !step?.result || step.status !== "done")
      return jsonError("result", "완료된 발언에서 선택하세요.", 400);
    const record = store(dir, {
      id: "saved-" + step.id,
      project: run.project,
      runId: run.id,
      stepId: step.id,
      title: (
        step.result.match(/^#{1,4}[ \t]+(.+)$/m)?.[1]?.trim() ||
        (run.turns?.find((t) => t.id === step.turnId)?.brief || run.brief)
          .split("\n")[0]
          .slice(0, 85) +
          " · " +
          step.role
      ).slice(0, 150),
      role: step.role,
      at: new Date().toISOString(),
      kind: "text",
      origin: "selected",
      text: step.result,
    });
    return NextResponse.json({ id: record.id });
  } catch {
    return jsonError(
      "save",
      "작업물 보관에 실패했습니다. 선택한 항목을 다시 확인하세요.",
      409,
    );
  }
}

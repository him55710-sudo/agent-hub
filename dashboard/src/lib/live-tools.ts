import { spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  readdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { codexEnvironment } from "./local-codex";

function spec(
  name: string,
  description: string,
  properties: Record<string, object>,
  required: string[],
) {
  return {
    type: "function",
    name,
    description,
    inputSchema: {
      type: "object",
      properties,
      required,
      additionalProperties: false,
    },
  };
}
export const codingTools = [
  spec(
    "hub_read",
    "작업 폴더 안 파일을 읽거나 디렉터리 항목을 나열한다. 상대 경로를 사용한다.",
    { path: { type: "string" } },
    ["path"],
  ),
  spec(
    "hub_write",
    "작업 폴더 안 파일을 실제로 작성한다. 기존 파일은 먼저 읽고 변경한다. 결과로 절대 경로를 돌려준다.",
    { path: { type: "string" }, content: { type: "string" } },
    ["path", "content"],
  ),
  spec(
    "hub_command",
    "선택한 작업 폴더에서 PowerShell 명령을 실행한다. 코드 빌드·검증·실행에 사용한다. 출력과 종료코드를 반환한다. 실행 제한 120초.",
    { command: { type: "string" } },
    ["command"],
  ),
];

export function workspacePath(root: string, input: string) {
  const base = realpathSync(root),
    target = resolve(base, input);
  function inside(path: string) {
    const part = relative(base, path);
    return part !== ".." && !part.startsWith(".." + sep) && !isAbsolute(part);
  }
  if (!inside(target))
    throw Error("선택한 프로젝트 폴더 안의 경로를 사용하세요.");
  let parent = target;
  while (!existsSync(parent)) parent = dirname(parent);
  if (!inside(realpathSync(parent)))
    throw Error("프로젝트 밖으로 연결된 경로입니다.");
  return target;
}

export async function executeCodingTool(
  root: string,
  name: string,
  args: any,
  signal: AbortSignal,
  output: (v: string) => void,
) {
  if (signal.aborted) throw Error("실행이 중단됐습니다.");
  if (name === "hub_read") {
    if (typeof args.path !== "string") throw Error("파일 경로가 필요합니다.");
    const path = workspacePath(root, args.path);
    return statSync(path).isDirectory()
      ? readdirSync(path).slice(0, 500).join("\n")
      : readFileSync(path, "utf8").slice(0, 100000);
  }
  if (name === "hub_write") {
    if (
      typeof args.path !== "string" ||
      typeof args.content !== "string" ||
      args.content.length > 500000
    )
      throw Error("경로와 50만 자 이내의 본문이 필요합니다.");
    const path = workspacePath(root, args.path);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, args.content, "utf8");
    output(path + "\n" + args.content.slice(0, 16000));
    return path + " 파일 저장 완료";
  }
  if (
    name !== "hub_command" ||
    typeof args.command !== "string" ||
    args.command.length > 20000
  )
    throw Error("지원하는 작업 도구와 명령을 선택하세요.");
  return new Promise<string>((resolveCommand, reject) => {
    const script =
      "$ErrorActionPreference = 'Stop'\n[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)\n" +
      args.command;
    const environment = codexEnvironment();
    const pathKey =
      Object.keys(environment).find((key) => key.toLowerCase() === "path") ||
      "Path";
    environment[pathKey] =
      dirname(process.execPath) + sep + ";" + (environment[pathKey] || "");
    const child = spawn(
      join(
        process.env.SystemRoot || "C:\\Windows",
        "System32/WindowsPowerShell/v1.0/powershell.exe",
      ),
      [
        "-NoProfile",
        "-NonInteractive",
        "-EncodedCommand",
        Buffer.from(script, "utf16le").toString("base64"),
      ],
      {
        cwd: root,
        windowsHide: true,
        env: environment,
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    let result = "",
      stopped = false;
    const capture = (data: Buffer) => {
      const text = data.toString("utf8");
      result = (result + text).slice(-50000);
      output(text);
    };
    child.stdout.on("data", capture);
    child.stderr.on("data", capture);
    const stop = () => {
      stopped = true;
      if (child.pid) {
        const killer = spawn(
          "taskkill.exe",
          ["/PID", String(child.pid), "/T", "/F"],
          { windowsHide: true, stdio: "ignore" },
        );
        killer.on("error", () => child.kill());
      }
    };
    const timer = setTimeout(stop, 120000);
    signal.addEventListener("abort", stop, { once: true });
    const clean = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", stop);
    };
    child.once("error", (e) => {
      clean();
      reject(e);
    });
    child.once("close", (code) => {
      clean();
      if (stopped)
        reject(Error("명령을 중단했습니다. 마지막 출력을 확인하세요."));
      else resolveCommand(`종료코드 ${code}\n${result}`);
    });
  });
}

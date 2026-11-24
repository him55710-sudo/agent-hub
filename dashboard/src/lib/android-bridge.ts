import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { writeTeamJson } from "./team-feed";
import type { ActiveRole } from "./operating-guide";
import { AGENTS } from "./agents";
import { androidEnvironment, androidExecutable, androidRuntimeList, type AndroidRuntime } from "./android-runtime";

const execute = promisify(execFile);
export type AndroidNode = {
  index: number;
  text: string;
  description: string;
  resource: string;
  className: string;
  packageName: string;
  bounds: string;
  editable: boolean;
  password: boolean;
  clickable: boolean;
};
type Selector = Pick<AndroidNode, "resource" | "className" | "description">;
export type AndroidApp = {
  package: string;
  input?: Selector;
  send?: Selector;
  response?: Selector;
};
export type AndroidConfig = {
  runtime?: AndroidRuntime;
  serial: string;
  apps: Partial<Record<ActiveRole, AndroidApp>>;
};
export type AndroidJob = {
  id: string;
  role: ActiveRole;
  body: string;
  at: string;
  state: "sending" | "submitted" | "uncertain" | "reply";
  wireText: string;
  device?: { runtime: AndroidRuntime; serial: string; package: string };
  reply?: string;
  replyAt?: string;
  detail?: string;
};
function read<T>(dir: string, file: string, fallback: T): T {
  try {
    return JSON.parse(readFileSync(join(dir, file), "utf8"));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return fallback;
    throw e;
  }
}
export function androidConfig(dir: string): AndroidConfig {
  return read(dir, "android-bridge.json", {
    serial: "127.0.0.1:5555",
    apps: {},
  });
}
export function androidJobs(dir: string): AndroidJob[] {
  return read(dir, "android-jobs.json", []);
}
function serial(value: string) {
  if (
    !/^127\.0\.0\.1:\d{4,5}$/.test(value) ||
    Number(value.split(":")[1]) > 65535
  )
    throw Error("BlueStacks에 표시된 127.0.0.1 로컬 ADB 주소를 입력하세요.");
  return value;
}
async function adb(dir: string, args: string[], binary = false) {
  const config = androidConfig(dir), runtime = config.runtime ?? "app-player";
  const path = await androidExecutable(runtime);
  if (!path)
    throw Error("BlueStacks의 ADB 실행 파일이 아직 설치되지 않았습니다.");
  return execute(path, ["-s", serial(config.serial), ...args], {
    env: androidEnvironment(runtime),
    windowsHide: true,
    timeout: 20000,
    maxBuffer: 12 * 1024 * 1024,
    encoding: binary ? "buffer" : "utf8",
  });
}
const decode = (v: string) =>
  v.replace(
    /&(quot|apos|amp|lt|gt);|&#(\d+);/g,
    (_, name: string, n: string) =>
      n
        ? String.fromCodePoint(Number(n))
        : { quot: '"', apos: "'", amp: "&", lt: "<", gt: ">" }[name] || "",
  );
export function androidNodes(xml: string): AndroidNode[] {
  return Array.from(xml.matchAll(/<node\b([^>]*)>/g), (m, index) => {
    const a = Object.fromEntries(
      Array.from(m[1].matchAll(/([\w-]+)="([^"]*)"/g), (x) => [
        x[1],
        decode(x[2]),
      ]),
    );
    const password = a.password === "true";
    return {
      index,
      text: password ? "" : a.text || "",
      description: password ? "" : a["content-desc"] || "",
      resource: a["resource-id"] || "",
      className: a.class || "",
      packageName: a.package || "",
      bounds: a.bounds || "",
      editable: a.class === "android.widget.EditText",
      password,
      clickable: a.clickable === "true",
    };
  });
}
async function hierarchy(dir: string) {
  await adb(dir, [
    "shell",
    "uiautomator",
    "dump",
    "/sdcard/agenthub-window.xml",
  ]);
  const result = await adb(dir, [
    "shell",
    "cat",
    "/sdcard/agenthub-window.xml",
  ]);
  return androidNodes(String(result.stdout));
}
export async function androidStatus(dir: string) {
  const config = androidConfig(dir),
    runtimes = await androidRuntimeList(),
    installed = !!runtimes.find(r=>r.id===(config.runtime ?? "app-player"))?.installed;
  let sdk: number | undefined, androidVersion: string | undefined;
  if (!installed)
    return {
      installed,
      connected: false,
      config,
      runtimes,
      packages: [] as string[],
      detail: "BlueStacks 설치와 앱 로그인이 필요합니다.",
      jobs: androidJobs(dir),
    };
  try {
    const state = await adb(dir, ["get-state"]);
    if (String(state.stdout).trim() !== "device")
      throw Error("ADB 연결 확인 필요");
    sdk = Number(String((await adb(dir,["shell","getprop","ro.build.version.sdk"])).stdout).trim());
    androidVersion = String((await adb(dir,["shell","getprop","ro.build.version.release"])).stdout).trim();
    if (config.runtime === "desktop" && sdk !== 36) throw Error("선택한 연결은 BlueStacks Desktop의 Android 16 기기가 아닙니다.");
    const size = await adb(dir,["shell","wm","size"]);
    if (!/(?:Physical|Override) size:\s*\d+x\d+/.test(String(size.stdout))) throw Error("ADB 제어 권한을 확인하세요.");
    if (String((await adb(dir,["shell","getprop","sys.boot_completed"])).stdout).trim() !== "1") throw Error("Android가 부팅 중입니다.");
    const packages = await adb(dir, ["shell", "pm", "list", "packages", "-3"]);
    return {
      installed,
      connected: true,
      config,
      runtimes, sdk, androidVersion,
      packages: String(packages.stdout)
        .split(/\r?\n/)
        .filter((v) => v.startsWith("package:"))
        .map((v) => v.slice(8)),
      detail: "실제 Android 기기 연결됨 · 앱별 로그인 상태를 확인하세요.",
      jobs: androidJobs(dir),
    };
  } catch (error) {
    const failure = (error as Error).message;
    return {
      installed,
      connected: false,
      config,
      runtimes, sdk, androidVersion,
      packages: [] as string[],
      detail: /error: closed/i.test(failure) && config.runtime === "desktop"
        ? "BlueStacks Desktop 설정 → 고급에서 Connect to Android at 127.0.0.1을 켜고 저장해 주세요."
        : sdk ? (failure.startsWith("Command failed:") ? "Android 제어 명령에 응답하지 않았습니다. 로컬 ADB 설정과 실행 상태를 확인하세요." : failure)
        : "선택한 BlueStacks에서 ADB를 켠 뒤 표시된 로컬 주소를 연결하세요.",
      jobs: androidJobs(dir),
    };
  }
}
export async function connectAndroid(dir: string, address: string, runtime: AndroidRuntime = androidConfig(dir).runtime ?? "app-player") {
  const target = serial(address);
  if (runtime === "desktop" && !/^127\.0\.0\.1:661\d$/.test(target)) throw Error("BlueStacks Desktop 설정의 127.0.0.1:6610~6619 주소를 입력하세요.");
  const path = await androidExecutable(runtime);
  if (!path) throw Error("BlueStacks 설치를 먼저 완료하세요.");
  await execute(path, ["connect", target], {
    windowsHide: true,
    timeout: 15000,
    env: androidEnvironment(runtime),
  });
  const prior = androidConfig(dir);
  const changedDevice = target !== prior.serial || runtime !== (prior.runtime ?? "app-player");
  writeTeamJson(dir, "android-bridge.json", { runtime, serial: target, apps: changedDevice ? {} : prior.apps });
  return androidStatus(dir);
}
const host = globalThis as typeof globalThis & { androidBridgeBusy?: boolean };
export async function androidLock<T>(action: () => Promise<T>): Promise<T> {
  if (host.androidBridgeBusy)
    throw Error("다른 앱 작업을 진행 중입니다. 잠시 후 다시 확인하세요.");
  host.androidBridgeBusy = true;
  try {
    return await action();
  } finally {
    host.androidBridgeBusy = false;
  }
}
export async function mapAndroidApp(
  dir: string,
  role: ActiveRole,
  app: AndroidApp,
) {
  if (
    !AGENTS.some((a) => a.key === role) ||
    !/^[a-zA-Z]\w*(?:\.[\w]+)+$/.test(app.package)
  )
    throw Error("실제 설치된 앱을 선택하세요.");
  const state = await androidStatus(dir);
  if (!state.packages.includes(app.package))
    throw Error("선택한 패키지가 Android에 설치되지 않았습니다.");
  for (const field of ["input", "send", "response"] as const) {
    if (
      app[field] &&
      (!app[field]!.className ||
        (!app[field]!.resource && !app[field]!.description))
    )
      throw Error("현재 화면에서 식별 가능한 요소를 선택하세요.");
  }
  const config = androidConfig(dir);
  config.apps[role] = app;
  writeTeamJson(dir, "android-bridge.json", config);
}
async function openApp(dir: string, role: ActiveRole) {
  const app = androidConfig(dir).apps[role];
  if (!app) throw Error("먼저 실제 앱 패키지를 연결하세요.");
  await adb(dir, [
    "shell",
    "monkey",
    "-p",
    app.package,
    "-c",
    "android.intent.category.LAUNCHER",
    "1",
  ]);
  return app;
}
export async function captureAndroid(dir: string, role?: ActiveRole) {
  if (role) await openApp(dir, role);
  const nodes = await hierarchy(dir);
  return { at: new Date().toISOString(), nodes };
}
export async function screenshotAndroid(dir: string) {
  return (await adb(dir, ["exec-out", "screencap", "-p"], true))
    .stdout as Buffer;
}
function element(nodes: AndroidNode[], selector?: Selector) {
  if (!selector)
    throw Error("실제 채팅 화면에서 입력칸과 전송 버튼을 지정하세요.");
  const matches = nodes.filter(
    (n) =>
      n.className === selector.className &&
      (selector.resource
        ? n.resource === selector.resource
        : n.description === selector.description),
  );
  if (matches.length !== 1 || matches[0].password)
    throw Error("채팅 요소를 현재 화면에서 하나로 확인하지 못했습니다.");
  return matches[0];
}
async function tap(dir: string, node: AndroidNode) {
  const b = node.bounds.match(/^\[(\d+),(\d+)\]\[(\d+),(\d+)\]$/);
  if (!b) throw Error("실제 화면 좌표를 확인하지 못했습니다.");
  await adb(dir, [
    "shell",
    "input",
    "tap",
    String(Math.round((+b[1] + +b[3]) / 2)),
    String(Math.round((+b[2] + +b[4]) / 2)),
  ]);
}
export function androidWireText(id: string, body: string) {
  // ADB's stock text input accepts ASCII. The app receives an explicit Unicode JSON request.
  const json = JSON.stringify({ request_id: id, text: body }).replace(
    /[^\x20-\x7e]|%/g,
    (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"),
  );
  return (
    "Agent Hub owner request. Decode this JSON and perform its text. Include request_id in your response. " +
    json
  );
}
export async function sendAndroidMessage(
  dir: string,
  id: string,
  role: ActiveRole,
  body: string,
) {
  const prior = androidJobs(dir).find((j) => j.id === id);
  if (prior) {
    if (prior.role !== role || prior.body !== body)
      throw Error("이미 다른 요청에 사용한 식별자입니다.");
    return prior;
  }
  const app = await openApp(dir, role),
    before = await hierarchy(dir),
    input = element(before, app.input);
  if (input.packageName !== app.package || before.some((n) => n.password))
    throw Error(
      "앱의 로그인·인증 화면은 BlueStacks에서 직접 완료한 뒤 채팅 화면을 여세요.",
    );
  if (!input.editable || input.text.trim())
    throw Error(
      "비어 있는 실제 채팅 입력칸을 확인하세요. 기존 초안은 화면에서 확인할 수 있습니다.",
    );
  element(before, app.send);
  const job: AndroidJob = {
    id,
    role,
    body,
    wireText: androidWireText(id, body),
    at: new Date().toISOString(),
    state: "sending",
    device: { runtime: androidConfig(dir).runtime ?? "app-player", serial: androidConfig(dir).serial, package: app.package },
  };
  const save = () => {
    const jobs = androidJobs(dir),
      i = jobs.findIndex((j) => j.id === id);
    if (i < 0) jobs.push(job);
    else jobs[i] = job;
    writeTeamJson(dir, "android-jobs.json", jobs);
  };
  save();
  try {
    await tap(dir, input);
    const text = job.wireText.replace(/ /g, "%s").replace(/'/g, "'\\''");
    await adb(dir, ["shell", "input", "text", "'" + text + "'"]);
    const typed = await hierarchy(dir);
    if (element(typed, app.input).text !== job.wireText)
      throw Error("입력된 원문을 대조하지 못했습니다. 앱의 초안을 확인하세요.");
    await tap(dir, element(typed, app.send));
    const after = await hierarchy(dir);
    if (element(after, app.input).text.trim())
      throw Error("전송 버튼을 눌렀지만 입력칸이 비워지지 않았습니다.");
    job.state = "submitted";
    job.detail = "실제 앱의 입력·전송 확인 · 서비스 답변 대기";
  } catch (e) {
    job.state = "uncertain";
    job.detail = (e as Error).message;
  }
  save();
  return job;
}
export async function readAndroidReply(dir: string, id: string) {
  const jobs = androidJobs(dir),
    job = jobs.find((j) => j.id === id);
  if (!job) throw Error("요청을 선택하세요.");
  const config = androidConfig(dir);
  if (job.device && (job.device.runtime !== (config.runtime ?? "app-player") || job.device.serial !== config.serial || job.device.package !== config.apps[job.role]?.package))
    throw Error("이 요청을 전송했던 Android 기기와 앱을 먼저 다시 연결하세요.");
  const app = await openApp(dir, job.role);
  if (!app.response) throw Error("실제 답변 요소를 먼저 지정하세요.");
  const nodes = await hierarchy(dir);
  const matches = nodes.filter(
    (n) =>
      n.packageName === app.package &&
      (app.response!.resource
        ? n.resource === app.response!.resource
        : n.description === app.response!.description) &&
      n.className === app.response!.className &&
      n.text.includes(id) &&
      !n.text.includes("Owner request from Cue team") &&
      !n.text.includes("Agent Hub owner request") &&
      !n.editable,
  );
  if (matches.length) {
    job.reply = matches.map((n) => n.text).join("\n");
    job.replyAt = new Date().toISOString();
    job.state = "reply";
    writeTeamJson(dir, "android-jobs.json", jobs);
  }
  return job;
}

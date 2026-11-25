import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { writeTeamJson } from "./team-feed";
import type { ActiveRole } from "./operating-guide";
import { AGENTS } from "./agents";
import { Parser } from "htmlparser2";
import { randomUUID } from "node:crypto";
import { androidInputArtifact, pasteAndroidText } from "./android-input";
import { androidEnvironment, androidExecutable, androidRuntimeList, type AndroidRuntime } from "./android-runtime";

const execute = promisify(execFile);
export type AndroidNode = {
  index: number;
  parentIndex?: number;
  text: string;
  description: string;
  resource: string;
  className: string;
  packageName: string;
  bounds: string;
  editable: boolean;
  password: boolean;
  clickable: boolean;
  enabled: boolean;
};
type Selector = Pick<AndroidNode, "resource" | "className" | "description"> & { anchor?: "input-bottom-right" };
export type AndroidApp = {
  package: string;
  maxInputChars?: number;
  requiredMarkers?: string[];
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
  state: "sending" | "prepared" | "submitted" | "uncertain" | "reply";
  wireText: string;
  device?: { runtime: AndroidRuntime; serial: string; package: string };
  reply?: string;
  replyAt?: string;
  detail?: string;
  origin?: { runId: string; title: string; from: "owner" | "Cue" | "team" };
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
async function adb(dir: string, args: string[], binary = false,timeoutMs=20000) {
  const config = androidConfig(dir), runtime = config.runtime ?? "app-player";
  const path = await androidExecutable(runtime);
  if (!path)
    throw Error("BlueStacks의 ADB 실행 파일이 아직 설치되지 않았습니다.");
  return execute(path, ["-s", serial(config.serial), ...args], {
    env: androidEnvironment(runtime),
    windowsHide: true,
    timeout: timeoutMs,
    maxBuffer: 12 * 1024 * 1024,
    encoding: binary ? "buffer" : "utf8",
  });
}
export function androidNodes(xml: string): AndroidNode[] {
  const nodes: AndroidNode[]=[];
  const parents: number[]=[];
  const parser=new Parser({onopentag(name,a){
    if(name!=="node") return;
    const password = a.password === "true";
    nodes.push({
      index:nodes.length,
      ...(parents.length ? { parentIndex: parents[parents.length-1] } : {}),
      text: password ? "" : a.text || "",
      description: password ? "" : a["content-desc"] || "",
      resource: a["resource-id"] || "",
      className: a.class || "",
      packageName: a.package || "",
      bounds: a.bounds || "",
      editable: a.class === "android.widget.EditText",
      password,
      clickable: a.clickable === "true",
      enabled: a.enabled !== "false",
    });
    parents.push(nodes.length-1);
  },onclosetag(name){if(name==="node")parents.pop();}},{xmlMode:true,decodeEntities:true});
  parser.end(xml);
  return nodes;
}
async function hierarchyXml(dir: string) {
  const path = "/data/local/tmp/agenthub-" + randomUUID() + ".xml";
  try {
    await adb(dir, ["shell", "uiautomator", "dump", path]);
    return String((await adb(dir, ["exec-out", "cat", path])).stdout);
  } finally {
    await adb(dir, ["shell", "rm", "-f", path]).catch(() => {});
  }
}
async function hierarchy(dir: string) {
  return androidNodes(await hierarchyXml(dir));
}
export function focusedAndroidPackage(dump: string) {
  return dump.match(/mCurrentFocus=Window\{[^}\r\n]*?\s([\w.]+)\//)?.[1];
}
export async function currentAndroidPackage(dir:string,timeoutMs=20000){return focusedAndroidPackage(String((await adb(dir,["shell","dumpsys","window"],false,timeoutMs)).stdout));}
// Passive observation never launches an app or changes the user's current screen.
export async function readCurrentAndroidScreen(dir: string, packages: readonly string[]) {
  return androidLock(async () => {
    const focus = () => currentAndroidPackage(dir);
    const packageName = await focus();
    if (!packageName || !packages.includes(packageName)) return;
    const xml = await hierarchyXml(dir);
    if (await focus() !== packageName) return;
    return { packageName, xml, nodes: androidNodes(xml) };
  });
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
const host = globalThis as typeof globalThis & { androidBridgeTail?: Promise<void>; androidBridgeQueued?: number };
export const androidBusy = () => (host.androidBridgeQueued || 0) > 0;
export async function androidLock<T>(action: () => Promise<T>): Promise<T> {
  host.androidBridgeQueued = (host.androidBridgeQueued || 0) + 1;
  const prior = host.androidBridgeTail ?? Promise.resolve();
  let release!: () => void;
  host.androidBridgeTail = new Promise<void>(resolve => { release = resolve; });
  await prior;
  try {
    return await action();
  } finally {
    host.androidBridgeQueued!--;
    release();
  }
}
export async function mapAndroidApp(
  dir: string,
  role: ActiveRole,
  app: AndroidApp,
) {
  if (app.maxInputChars !== undefined && (!Number.isInteger(app.maxInputChars) || app.maxInputChars < 100 || app.maxInputChars > 50000)) throw Error("앱의 실제 입력 제한을 확인하세요.");
  if (
    !AGENTS.some((a) => a.key === role) ||
    !/^[a-zA-Z]\w*(?:\.[\w]+)+$/.test(app.package)
  )
    throw Error("실제 설치된 앱을 선택하세요.");
  const state = await androidStatus(dir);
  if (!state.packages.includes(app.package))
    throw Error("선택한 패키지가 Android에 설치되지 않았습니다.");
  for (const field of ["input", "send", "response"] as const) {
    if (app[field]?.anchor && (field!=="send" || app[field]!.anchor!=="input-bottom-right")) throw Error("지원하는 전송 버튼 위치를 선택하세요.");
    if (
      app[field] &&
      (!app[field]!.className ||
        (!app[field]!.resource && !app[field]!.description && (app.requiredMarkers?.length ?? 0) < 2))
    )
      throw Error("현재 화면에서 식별 가능한 요소를 선택하세요.");
  }
  if (app.requiredMarkers && (app.requiredMarkers.length > 8 || app.requiredMarkers.some(m=>typeof m!=="string" || !m.trim() || m.length>100)))
    throw Error("현재 채팅 화면의 확인 항목을 선택하세요.");
  if (app.requiredMarkers?.length) verifyAndroidChat(await hierarchy(dir), app);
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
export async function screenshotAndroid(dir: string,timeoutMs=20000) {
  return (await adb(dir, ["exec-out", "screencap", "-p"], true,timeoutMs))
    .stdout as Buffer;
}
export function verifyAndroidChat(nodes: AndroidNode[], app: AndroidApp) {
  const own = nodes.filter(n=>n.packageName===app.package);
  if (!own.length) throw Error("실제 앱 화면이 다른 창에 가려졌거나 전환 중입니다. 앱 화면을 확인하세요.");
  if (own.some(n=>n.password)) throw Error("로그인·인증 화면에서는 입력하지 않습니다. 앱의 채팅 화면을 여세요.");
  if (app.requiredMarkers?.some(marker=>!own.some(n=>n.text===marker || n.description===marker)))
    throw Error("연결할 때 확인한 채팅 화면이 아닙니다. 앱의 대화창을 다시 여세요.");
  return own;
}
export async function waitAndroidChat(read:()=>Promise<AndroidNode[]>,app:AndroidApp,pause=()=>new Promise<void>(resolve=>setTimeout(resolve,250))) {
  // Launching an app can return before its chat header has appeared. Only observe;
  // never type, weaken the saved markers, or retry a send across this boundary.
  for(let attempt=0;;attempt++) {
    const nodes=await read();
    try { verifyAndroidChat(nodes,app); return nodes; }
    catch(error) { if(attempt>=2 || nodes.some(node=>node.password))throw error; await pause(); }
  }
}
export function selectAndroidElement(nodes: AndroidNode[], selector?: Selector) {
  if (!selector)
    throw Error("실제 채팅 화면에서 입력칸과 전송 버튼을 지정하세요.");
  let matches = nodes.filter(
    (n) =>
      n.className === selector.className &&
      (selector.resource
        ? n.resource === selector.resource
        : n.description === selector.description),
  );
  if (selector.anchor === "input-bottom-right") {
    const inputs=nodes.filter(n=>n.editable&&!n.password);
    if (inputs.length!==1) throw Error("전송 버튼의 기준 입력칸을 확인하지 못했습니다.");
    const rect=(n:AndroidNode)=>n.bounds.match(/^\[(\d+),(\d+)\]\[(\d+),(\d+)\]$/)?.slice(1).map(Number);
    const box=rect(inputs[0]);
    if (!box) throw Error("입력칸의 실제 위치를 확인하세요.");
    const candidates=matches.filter(n=>{
      const b=rect(n); if(!b||!n.clickable)return false;
      const x=(b[0]+b[2])/2,y=(b[1]+b[3])/2;
      return y>=box[3] && y<=box[3]+160 && Math.abs(x-box[2])<=Math.max(160,(box[2]-box[0])*.15);
    }).sort((a,b)=>rect(b)![2]-rect(a)![2]);
    if(candidates.length>1 && rect(candidates[0])![2]===rect(candidates[1])![2]) throw Error("전송 버튼 위치가 겹칩니다. 실제 화면을 다시 확인하세요.");
    // Cue hides the send arrow over its input limit, leaving only the microphone.
    // Require the observed microphone + arrow pair and the arrow at the input's right edge.
    matches = candidates.length >= 2 && Math.abs((rect(candidates[0])![0]+rect(candidates[0])![2])/2-box[2]) <= 64 ? candidates.slice(0,1) : [];
  }
  if (matches.length !== 1 || matches[0].password || matches[0].enabled === false)
    throw Error("채팅 요소를 현재 화면에서 하나로 확인하지 못했습니다.");
  return matches[0];
}
const element=selectAndroidElement;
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
export function androidWireText(id: string, body: string, unicode = false) {
  // Stock ADB key events need ASCII escapes; the verified paste helper preserves Unicode directly.
  const raw = JSON.stringify({ request_id: id, text: body });
  const json = unicode ? raw : raw.replace(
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
  origin?: AndroidJob["origin"],
) {
  const prior = androidJobs(dir).find((j) => j.id === id);
  if (prior) {
    if (prior.role !== role || prior.body !== body)
      throw Error("이미 다른 요청에 사용한 식별자입니다.");
    return prior;
  }
  const app = await openApp(dir, role),
    before = await waitAndroidChat(()=>hierarchy(dir),app),
    input = element(verifyAndroidChat(before,app), app.input);
  const artifact = androidConfig(dir).runtime === "desktop" ? androidInputArtifact() : undefined;
  const wireText = androidWireText(id, body, !!artifact);
  const inputLimit = app.maxInputChars ?? (role === "Cue" ? 3000 : undefined);
  if (inputLimit && wireText.length > inputLimit) throw Error(`실제 앱의 ${inputLimit}자 입력 제한을 넘었습니다. 한국어 전달 인코딩을 포함한 길이입니다. 요청을 줄이거나 원문 입력 연결을 사용하세요.`);
  if (input.packageName !== app.package || before.some((n) => n.password))
    throw Error(
      "앱의 로그인·인증 화면은 BlueStacks에서 직접 완료한 뒤 채팅 화면을 여세요.",
    );
  if (!input.editable || input.text.trim())
    throw Error(
      "비어 있는 실제 채팅 입력칸을 확인하세요. 기존 초안은 화면에서 확인할 수 있습니다.",
    );
  const job: AndroidJob = {
    id,
    role,
    body,
    wireText,
    at: new Date().toISOString(),
    state: "sending",
    ...(origin ? { origin } : {}),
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
    if (artifact) await pasteAndroidText(dir, artifact, app, job.wireText, inputLimit, args => adb(dir, args));
    else {
    await tap(dir, input);
    // Large injected strings can be truncated by a busy native composer (observed in Vooy).
    for (let offset = 0; offset < job.wireText.length; offset += 120) {
      const text = job.wireText.slice(offset, offset + 120).replace(/ /g, "%s").replace(/'/g, "'\\''");
      await adb(dir, ["shell", "input", "text", "'" + text + "'"]);
    }
    }
    const typed = await hierarchy(dir);
    if (element(verifyAndroidChat(typed,app), app.input).text !== job.wireText)
      throw Error("입력된 원문을 대조하지 못했습니다. 앱의 초안을 확인하세요.");
    job.state = "prepared";
    job.detail = "실제 앱에 원문 입력 확인 · 전송 버튼 연결 대기";
    save();
    if (app.send) return submitAndroidMessage(dir,id);
  } catch (e) {
    job.state = "uncertain";
    job.detail = (e as Error).message;
  }
  save();
  return job;
}
function verifyJobDevice(job: AndroidJob, config: AndroidConfig) {
  if (job.device && (job.device.runtime !== (config.runtime ?? "app-player") || job.device.serial !== config.serial || job.device.package !== config.apps[job.role]?.package))
    throw Error("이 요청을 전송했던 Android 기기와 앱을 먼저 다시 연결하세요.");
}
export async function submitAndroidMessage(dir: string, id: string) {
  const jobs=androidJobs(dir), job=jobs.find(j=>j.id===id);
  if (!job) throw Error("앱에 준비한 요청을 선택하세요.");
  if (job.state!=="prepared") return job;
  verifyJobDevice(job,androidConfig(dir));
  const app=await openApp(dir,job.role);
  try {
    const nodes=verifyAndroidChat(await hierarchy(dir),app);
    if (nodes.some(n => /Button$/.test(n.className) && ["붙여넣기", "전체 선택", "Paste", "Select all"].includes(n.text || n.description))) throw Error("텍스트 편집 메뉴가 열려 있습니다. 입력칸을 한 번 눌러 닫은 뒤 전송하세요.");
    if (element(nodes,app.input).text!==job.wireText) throw Error("앱 초안이 변경됐습니다. 원문을 확인하세요.");
    const send=element(nodes,app.send);
    // Persist the ambiguous boundary before the irreversible send click.
    job.state="sending"; job.detail="실제 앱에서 전송 확인 중";
    writeTeamJson(dir,"android-jobs.json",jobs);
    await tap(dir,send);
    const after=verifyAndroidChat(await hierarchy(dir),app);
    if (element(after,app.input).text.trim()) throw Error("전송 버튼을 눌렀지만 입력칸이 비워지지 않았습니다.");
    if (!androidMessageVisible(after, app, job)) throw Error("입력칸은 비었지만 실제 대화의 전송 원문을 확인하지 못했습니다. 자동 재전송하지 않습니다.");
    job.state="submitted"; job.detail="실제 앱의 입력·전송 확인 · 서비스 답변 대기";
  } catch(error) {job.state="uncertain";job.detail=(error as Error).message;}
  writeTeamJson(dir,"android-jobs.json",jobs);
  return job;
}
export async function readAndroidReply(dir: string, id: string) {
  const jobs = androidJobs(dir),
    job = jobs.find((j) => j.id === id);
  if (!job) throw Error("요청을 선택하세요.");
  const config = androidConfig(dir);
  verifyJobDevice(job,config);
  const app = await openApp(dir, job.role);
  if (!app.response) throw Error("실제 답변 요소를 먼저 지정하세요.");
  const nodes = verifyAndroidChat(await hierarchy(dir),app);
  const reply = app.package === "com.vooy.mobile" && job.origin
    ? await readVooyPacket(dir, app, job, nodes)
    : extractAndroidReply(nodes,app,job,jobs.map(item=>item.wireText));
  if (reply) {
    job.reply = reply;
    job.replyAt = new Date().toISOString();
    job.state = "reply";
    job.detail = "실제 앱에서 같은 요청 ID의 답변 확인";
    writeTeamJson(dir, "android-jobs.json", jobs);
  }
  return job;
}
export function observeAndroidReplies(dir: string, role: ActiveRole, nodes: AndroidNode[]) {
  const config = androidConfig(dir), app = config.apps[role];
  if (!app?.response) return;
  verifyAndroidChat(nodes, app);
  const jobs = androidJobs(dir);
  let changed = false;
  for (const job of jobs.filter(j => j.role === role && j.state !== "prepared" && j.state !== "sending")) {
    if (job.device && (job.device.runtime !== (config.runtime ?? "app-player") || job.device.serial !== config.serial || job.device.package !== app.package)) continue;
    if(job.origin && job.state==="reply" && job.reply && (/^AH-DONE [a-f0-9-]+ \w+\n[\s\S]*\nAH-END\s*$/.test(job.reply) || job.reply.trim()===`AH-CONTEXT-OK ${job.id}`))continue;
    const reply = extractAndroidReply(nodes, app, job,jobs.map(item=>item.wireText));
    if (!reply || reply === job.reply) continue;
    job.reply = reply; job.replyAt = new Date().toISOString(); job.state = "reply";
    job.detail = "실제 앱에서 같은 요청 ID의 답변 자동 수신";
    changed = true;
  }
  if (changed) writeTeamJson(dir, "android-jobs.json", jobs);
}
export function extractAndroidReply(nodes: AndroidNode[], app: AndroidApp, job: AndroidJob, outgoingWires: string[] = [job.wireText]) {
  if (!app.response) return;
  // Later outgoing messages quote earlier request IDs. A clipped outgoing bubble
  // must never replace the earlier agent's real receipt.
  nodes=nodes.filter(node=>{
    const value=(node.text||node.description).trim();
    return value.length<=40 || !value.includes(job.id) || !outgoingWires.some(wire=>wire?.includes(value) || wire?.includes(value.replace(/\\\\/g,"\\")));
  });
  if(app.package === "com.pickle.client") {
    const seeds=nodes.filter(n=>n.packageName===app.package && n.className===app.response!.className && !n.editable && n.text.includes(job.id) && !n.text.includes("Agent Hub owner request") && !job.wireText.includes(n.text) && !job.body.includes(n.text));
    const groups=[...new Set(seeds.map(seed=>seed.parentIndex===undefined ? seed.text : nodes.filter(n=>n.packageName===app.package && n.parentIndex===seed.parentIndex && n.className===app.response!.className && !n.editable).map(n=>n.text).filter(Boolean).join("\n")))];
    const safe=groups.filter(text=>!text.includes("Agent Hub owner request") && !text.includes("Owner request from Cue team"));
    if(job.origin)return safe.find(text=>/^AH-DONE [a-f0-9-]+ Pickle\b/.test(text) && /(?:^|\n)AH-END\s*$/.test(text)) || safe.find(text=>/AUTOSS-ASK\s*\|/.test(text));
    return safe.length?safe.join("\n"):undefined;
  }
  if (app.package === "com.vooy.mobile" && job.origin) {
    const blocks=vooyReplyBlocks(nodes), packet=vooyPacket(blocks,job);
    if(packet)return packet;
    return blocks.find(text=>text.includes(job.id) && /AUTOSS-ASK\s*\|/.test(text));
  }
  const matches = nodes.filter(
    (n) =>
      n.packageName === app.package &&
      (!app.response!.resource || n.resource === app.response!.resource) &&
      (n.className === app.response!.className || (app.package === "ai.manus.agents" && n.className === "android.widget.ImageView")) &&
      !n.editable,
  ).map(n=>(n.text || n.description).trim()).filter(text=>text.includes(job.id)
    && !text.includes("Owner request from Cue team") && !text.includes("Agent Hub owner request")
    && !job.wireText.includes(text) && !job.body.includes(text));
  if(job.origin) {
    if(job.body.startsWith("Context part "))return matches.find(text=>text===`AH-CONTEXT-OK ${job.id}`);
    return matches.find(text=>new RegExp(`^AH-DONE [a-f0-9-]+ ${job.role}\\b`).test(text) && /(?:^|\n)AH-END\s*$/.test(text) && text.includes("request_id: "+job.id))
      || matches.find(text=>/AUTOSS-ASK\s*\|/.test(text));
  }
  return matches.length ? [...new Set(matches)].join("\n") : undefined;
}

// Vooy virtualizes long replies into several accessible message bubbles. A viewport
// can contain only the end, so a project receipt must join overlapping real pages.
export function vooyReplyBlocks(nodes: AndroidNode[]) {
  const byIndex = new Map(nodes.map(node => [node.index, node]));
  const inConversation = (node: AndroidNode) => {
    let parent = node.parentIndex;
    for (let depth=0; parent !== undefined && depth<30; depth++) {
      const current=byIndex.get(parent);
      if (!current) return false;
      if (current.className === "android.widget.ScrollView" && current.description === "대화 내용") return true;
      parent=current.parentIndex;
    }
    return false;
  };
  return nodes.filter(n=>n.packageName==="com.vooy.mobile" && n.className==="android.widget.Button" && n.description && inConversation(n))
    .map(n=>n.description.trim()).filter(text=>!text.includes("Agent Hub owner request") && !text.includes("Owner request from Cue team"));
}
export function mergeAndroidReplyPages(older: string[], newer: string[]) {
  if (!older.length || !newer.length) return undefined;
  for (let count=Math.min(older.length,newer.length); count>0; count--)
    if (older.slice(-count).every((value,index)=>value===newer[index])) return [...older.slice(0,-count),...newer];
}
export function vooyPacket(blocks: string[], job: AndroidJob) {
  const text=blocks.join("\n"), starts=[...text.matchAll(/(?:^|\n)AH-DONE [a-f0-9-]+ Vooy\b/g)];
  for (const start of starts.reverse()) {
    const packet=text.slice(start.index!+(text[start.index!]==="\n"?1:0)), end=packet.match(/(?:^|\n)AH-END\b/);
    if (!end) continue;
    const completed=packet.slice(0,end.index!+end[0].length);
    if (completed.includes(job.id) && !completed.includes("Agent Hub owner request")) return completed;
  }
}
async function readVooyPacket(dir: string, app: AndroidApp, job: AndroidJob, initial: AndroidNode[]) {
  let nodes=initial, blocks=vooyReplyBlocks(nodes), moved=0;
  const swipe=async(down:boolean)=>{
    const own=verifyAndroidChat(nodes,app), views=own.filter(n=>n.className==="android.widget.ScrollView" && n.description==="대화 내용");
    if(views.length!==1)return false;
    const box=views[0].bounds.match(/^\[(\d+),(\d+)\]\[(\d+),(\d+)\]$/)?.slice(1).map(Number);
    if(!box)return false;
    const input=element(own,app.input), inputTop=Number(input.bounds.match(/^\[\d+,(\d+)\]/)?.[1]);
    const bottom=Math.min(box[3],inputTop)-40, top=Math.max(box[1]+160,bottom-280), x=Math.round((box[0]+box[2])/2);
    if(!Number.isFinite(bottom)||bottom-top<80)return false;
    await adb(dir,["shell","input","swipe",String(x),String(down?bottom:top),String(x),String(down?top:bottom),"450"]);
    nodes=verifyAndroidChat(await hierarchy(dir),app);
    return true;
  };
  try {
    for(let page=0;page<8;page++) {
      const packet=vooyPacket(blocks,job) || extractAndroidReply(nodes,app,job);
      if(packet)return packet;
      if(!await swipe(false))break;
      moved++;
      const older=vooyReplyBlocks(nodes), merged=mergeAndroidReplyPages(older,blocks);
      if(!merged || (merged.length===blocks.length && merged.every((value,index)=>value===blocks[index])))break;
      blocks=merged;
    }
    return vooyPacket(blocks,job);
  } finally {
    // Explicit project collection restores the conversation's latest viewport.
    for(let step=0;step<moved;step++)if(!await swipe(true))break;
  }
}
export function androidMessageVisible(nodes: AndroidNode[], app: AndroidApp, job: AndroidJob) {
  return !!extractAndroidReply(nodes, app, job) || nodes.some(n => {
    const value = (n.text || n.description).trim();
    return n.packageName === app.package && !n.editable && value.length > job.id.length + 20 && value.includes(job.id) && (value.includes(job.wireText) || job.wireText.includes(value));
  });
}

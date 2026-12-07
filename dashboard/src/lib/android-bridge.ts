import { execFile } from "node:child_process";
import { AsyncLocalStorage } from "node:async_hooks";
import {completeScreenPng} from "./screen-image";
import { promisify } from "node:util";
import { readLocalJson } from "./local-json";
import { join } from "node:path";
import { writeTeamJson } from "./team-feed";
import type { ActiveRole } from "./operating-guide";
import { AGENTS } from "./agents";
import { Parser } from "htmlparser2";
import { randomUUID } from "node:crypto";
import { contextMayUseAndroid, ContextSendDeferred } from "./execution-context";
import { androidInputArtifact, pasteAndroidText } from "./android-input";
import { cueBallotOnHeader } from "./project-plan";
import { androidEnvironment, androidExecutable, androidRuntimeList, supportsAndroidUnicode, type AndroidRuntime } from "./android-runtime";
import { launchAndroidApp } from "./android-launch";
import { BackgroundProbe } from "./background-probe";

const execute = promisify(execFile);
export const androidApps = { Cue: "ai.manus.agents", Pickle: "com.pickle.client", Vooy: "com.vooy.mobile" } as const;
export type AndroidRole = keyof typeof androidApps;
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
  scrollable?: boolean;
};
type Selector = Pick<AndroidNode, "resource" | "className" | "description"> & { anchor?: "input-bottom-right" };
export type AndroidApp = {
  package: string;
  verifyComposerSend?: true;
  maxInputChars?: number;
  requiredMarkers?: string[];
  input?: Selector;
  send?: Selector;
  response?: Selector;
};
type AndroidTarget = {
  runtime?: AndroidRuntime;
  serial: string;
};
export type AndroidConfig = AndroidTarget & {
  apps: Partial<Record<ActiveRole, AndroidApp>>;
  devices?: Partial<Record<ActiveRole, AndroidTarget>>;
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
  splitDraftVerified?: boolean;
  wireFormat?: "readable";
  draftParked?: boolean;
  detail?: string;
  origin?: { runId: string; stepId?: string; title: string; from: "owner" | "Cue" | "team" };
};
function read<T>(dir: string, file: string, fallback: T): T {
  return readLocalJson(join(dir,file),fallback);
}
export function androidConfig(dir: string): AndroidConfig {
  return read(dir, "android-bridge.json", {
    serial: "127.0.0.1:5555",
    apps: {},
  });
}
function targetFor(config: AndroidConfig, role?: ActiveRole): AndroidTarget {
  const target = role ? config.devices?.[role] ?? config : config;
  return { runtime: target.runtime ?? "app-player", serial: serial(target.serial) };
}
export function androidDeviceConfig(dir: string, role?: ActiveRole): AndroidConfig {
  const config = androidConfig(dir);
  return { ...config, ...targetFor(config, role) };
}
const session = new AsyncLocalStorage<{ dir: string; config: AndroidConfig }>();
function sessionConfig(dir: string, role?: ActiveRole) {
  const binding = session.getStore();
  return binding?.dir === dir ? binding.config : androidDeviceConfig(dir, role);
}
export function androidJobs(dir: string): AndroidJob[] {
  return read(dir, "android-jobs.json", []);
}
function serial(value: string) {
  if (
    !/^127\.0\.0\.1:\d{4,5}$/.test(value) ||
    Number(value.split(":")[1]) > 65535 ||
    Number(value.split(":")[1]) < 1024
  )
    throw Error("Android 실행기에 표시된 127.0.0.1 로컬 ADB 주소를 입력하세요.");
  return "127.0.0.1:" + Number(value.split(":")[1]);
}
async function adb(dir: string, args: string[], binary = false,timeoutMs=20000) {
  const config = sessionConfig(dir), runtime = config.runtime ?? "app-player";
  const path = await androidExecutable(runtime);
  if (!path)
    throw Error("선택한 Android 실행기의 ADB 실행 파일이 아직 설치되지 않았습니다.");
  return execute(path, ["-s", serial(config.serial), ...args], {
    env: androidEnvironment(runtime),
    windowsHide: true,
    timeout: timeoutMs,
    maxBuffer: 12 * 1024 * 1024,
    encoding: binary ? "buffer" : "utf8",
  });
}
const adbReconnects = new Map<string, number>();
async function readWithAndroidReconnect<T>(dir: string, read: () => Promise<T>) {
  try { return await read(); }
  catch (error) {
    const { runtime, serial: address } = sessionConfig(dir);
    const failure = error as { stderr?: string };
    if ((runtime !== "desktop" && runtime !== "sdk") ||
      !/device ['"][^'"]+['"] not found|no devices\/emulators found/i.test(failure.stderr || "")) throw error;
    const key = `${runtime}:${address}`, now = Date.now();
    if (now - (adbReconnects.get(key) || 0) < 25_000) throw error;
    adbReconnects.set(key, now);
    const path = await androidExecutable(runtime);
    if (!path) throw error;
    // Reattach only the saved loopback endpoint, then retry the read once.
    await execute(path, ["connect", serial(address)], { env: androidEnvironment(runtime), windowsHide: true, timeout: 3500 });
    return read();
  }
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
      scrollable: a.scrollable === "true",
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
export async function currentAndroidPackage(dir:string,timeoutMs=20000){
  const result = await readWithAndroidReconnect(dir, () => adb(dir,["shell","dumpsys","window"],false,timeoutMs));
  return focusedAndroidPackage(String(result.stdout));
}
// Passive observation never launches an app or changes the user's current screen.
export async function readCurrentAndroidScreen(dir: string, packages: readonly string[], role?: ActiveRole) {
  return androidLock(async () => {
    const focus = () => currentAndroidPackage(dir);
    const packageName = await focus();
    if (!packageName || !packages.includes(packageName)) return;
    const xml = await hierarchyXml(dir);
    if (await focus() !== packageName) return;
    return { packageName, xml, nodes: androidNodes(xml), target: targetFor(sessionConfig(dir)) };
  }, {dir,role});
}
export async function readBoundAndroidConversation(dir:string,role:ActiveRole){
  if(androidBusy(dir,role))return;
  return androidLock(async()=>{
    const config=sessionConfig(dir),app=config.apps[role];
    if(!app?.requiredMarkers?.length)return;
    const original=await currentAndroidPackage(dir);
    const originalRole=Object.entries(config.apps).find(([key,candidate])=>
      candidate?.package===original && sameTarget(androidDeviceConfig(dir,key as ActiveRole),targetFor(config)))?.[0] as ActiveRole|undefined;
    // Collect only the already-bound chats. A pending request takes the next lock.
    try{
      await openApp(dir,role);
      await waitAndroidChat(()=>hierarchy(dir),app);
      const xml=await hierarchyXml(dir),nodes=androidNodes(xml);
      verifyAndroidChat(nodes,app);
      if(await currentAndroidPackage(dir)!==app.package)return;
      noteAndroidChat(dir,role,config,app,nodes);
      return {packageName:app.package,xml,nodes,target:targetFor(config)};
    }finally{
      if(originalRole&&originalRole!==role)await openApp(dir,originalRole);
    }
  }, {dir,role});
}
export function androidStatus(dir: string, role?: ActiveRole) {
  const config = sessionConfig(dir, role);
  return session.run({dir,config}, () => inspectAndroidStatus(dir,config));
}
type DeviceStatus = Awaited<ReturnType<typeof inspectAndroidStatus>>;
const dashboardRegistry = globalThis as typeof globalThis & { androidDashboardProbes?: Map<string,BackgroundProbe<DeviceStatus>> };
/** Cached observation only. Setup and mapping still require androidStatus's fresh checks. */
export function androidDashboardStatus(dir: string, role?: ActiveRole) {
  const config = androidDeviceConfig(dir,role);
  const key = JSON.stringify([dir,config.runtime,config.serial]);
  const probes = dashboardRegistry.androidDashboardProbes ??= new Map<string, BackgroundProbe<DeviceStatus>>();
  let probe = probes.get(key);
  if (!probe) { probe = new BackgroundProbe<DeviceStatus>(); probes.set(key,probe); }
  const state = probe.snapshot(() => androidStatus(dir,role), value => value.connected);
  const fresh = state.checkedAt !== undefined && Date.now() - state.checkedAt < 45_000;
  const value = state.value;
  return {
    ...value, config, jobs:androidJobs(dir), runtimes:value?.runtimes ?? [], packages:value?.packages ?? [],
    installed:value?.installed ?? false,
    connected:!!value?.connected && !state.failed && fresh,
    checking:state.checking, checkedAt:state.checkedAt ? new Date(state.checkedAt).toISOString() : undefined,
    nextCheckAt:state.nextCheckAt ? new Date(state.nextCheckAt).toISOString() : undefined,
    detail:state.failed ? "Android 응답 지연 · 재연결을 확인하는 동안 다른 에이전트는 계속 사용할 수 있습니다."
      : !fresh ? "Android 연결 확인 중 · 마지막 점검 결과를 갱신하고 있습니다." : value!.detail,
  };
}
async function inspectAndroidStatus(dir: string, config: AndroidConfig) {
  const sdkEmulator = config.runtime === "sdk";
  const deadline = Date.now() + (sdkEmulator ? 24_000 : 12_000);
  const check = (args:string[]) => {
    const remaining = deadline-Date.now();
    if (remaining <= 0) throw Error("Android 연결 점검 시간이 초과됐습니다.");
    return adb(dir,args,false,Math.min(sdkEmulator ? 7000 : 3000,remaining));
  };
  const runtimes = await androidRuntimeList(),
    installed = !!runtimes.find(r=>r.id===(config.runtime ?? "app-player"))?.installed;
  let sdk: number | undefined, androidVersion: string | undefined;
  if (!installed)
    return {
      installed,
      connected: false,
      config,
      runtimes,
      packages: [] as string[],
      detail: "선택한 Android 실행기와 ADB를 준비한 뒤 앱에 로그인하세요.",
      jobs: androidJobs(dir),
    };
  try {
    const state = await readWithAndroidReconnect(dir, () => check(["get-state"]));
    if (String(state.stdout).trim() !== "device")
      throw Error("ADB 연결 확인 필요");
    sdk = Number(String((await check(["shell","getprop","ro.build.version.sdk"])).stdout).trim());
    androidVersion = String((await check(["shell","getprop","ro.build.version.release"])).stdout).trim();
    if (config.runtime === "desktop" && sdk !== 36) throw Error("선택한 연결은 BlueStacks Desktop의 Android 16 기기가 아닙니다.");
    const size = await check(["shell","wm","size"]);
    if (!/(?:Physical|Override) size:\s*\d+x\d+/.test(String(size.stdout))) throw Error("ADB 제어 권한을 확인하세요.");
    if (String((await check(["shell","getprop","sys.boot_completed"])).stdout).trim() !== "1") throw Error("Android가 부팅 중입니다.");
    const packages = await check(["shell", "pm", "list", "packages", "-3"]);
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
        : "선택한 Android 실행기에서 ADB를 켠 뒤 로컬 주소를 확인하세요.",
      jobs: androidJobs(dir),
    };
  }
}
function sameTarget(first: AndroidTarget, second: AndroidTarget) {
  return first.runtime === second.runtime && first.serial === second.serial;
}
export async function connectAndroid(dir: string, address: string, selection?: AndroidRuntime, role?: ActiveRole) {
  const runtime = selection ?? targetFor(androidConfig(dir),role).runtime ?? "app-player";
  const target = serial(address);
  if (runtime === "desktop" && !/^127\.0\.0\.1:661\d$/.test(target)) throw Error("BlueStacks Desktop 설정의 127.0.0.1:6610~6619 주소를 입력하세요.");
  const path = await androidExecutable(runtime);
  if (!path) throw Error("선택한 Android 실행기의 ADB를 설치하세요.");
  await execute(path, ["connect", target], {
    windowsHide: true,
    timeout: 15000,
    env: androidEnvironment(runtime),
  });
  const endpoint = {runtime, serial:target};
  const status = await session.run({dir,config:{...androidConfig(dir),...endpoint}}, () => androidStatus(dir));
  if (!status.connected) throw Error(status.detail);
  const prior = androidConfig(dir), apps = {...prior.apps};
  if (role) {
    if (!sameTarget(targetFor(prior,role),endpoint)) delete apps[role];
    writeTeamJson(dir, "android-bridge.json", {...prior,apps,devices:{...prior.devices,[role]:endpoint}});
  } else {
    if (!sameTarget(targetFor(prior),endpoint)) {
      for (const key of Object.keys(apps) as ActiveRole[]) if (!prior.devices?.[key]) delete apps[key];
    }
    writeTeamJson(dir, "android-bridge.json", {...prior,...endpoint,apps});
  }
  return {...status,config:androidDeviceConfig(dir,role)};
}
export function useSharedAndroidDevice(dir: string, role: ActiveRole) {
  const config = androidConfig(dir);
  if (!config.devices?.[role]) return;
  if (!sameTarget(targetFor(config,role),targetFor(config))) delete config.apps[role];
  delete config.devices[role];
  writeTeamJson(dir,"android-bridge.json",config);
}
type AndroidLane = { tail: Promise<void>; queued: number };
type AndroidChatCheck = { binding: string; at: number };
const host = globalThis as typeof globalThis & { androidBridgeLanes?: Map<string,AndroidLane>; androidChatChecks?: Map<string,AndroidChatCheck> };
const deviceLanes = host.androidBridgeLanes ??= new Map<string,AndroidLane>();
const chatChecks = host.androidChatChecks ??= new Map<string,AndroidChatCheck>();
const chatKey = (dir:string,role:ActiveRole) => JSON.stringify([dir,role]);
const chatBinding = (config:AndroidConfig,app?:AndroidApp) => JSON.stringify([config.serial,config.runtime,app]);
function noteAndroidChat(dir:string,role:ActiveRole,config:AndroidConfig,app:AndroidApp,nodes:AndroidNode[]) {
  if (!app.requiredMarkers?.length || !app.input || !app.response) return;
  const key=chatKey(dir,role);
  try {
    const input=selectAndroidElement(nodes.filter(node=>node.packageName===app.package),app.input);
    if (input.editable && !input.text.trim()) {
      chatChecks.set(key, { binding:chatBinding(config,app), at:Date.now() });
      return;
    }
  } catch { /* An unverified composer does not provide readiness evidence. */ }
  chatChecks.delete(key);
}
export function recentAndroidChat(dir:string,role:ActiveRole,now=Date.now()) {
  const config=androidDeviceConfig(dir,role),seen=chatChecks.get(chatKey(dir,role));
  if (seen && seen.binding===chatBinding(config,config.apps[role]) && now>=seen.at && now-seen.at<150_000)
    return seen.at;
}
export const androidBusy = (dir?: string, role?: ActiveRole) => dir ?
  deviceLanes.has(androidDeviceConfig(dir,role).serial) : deviceLanes.size > 0;
export const androidForegroundChanged = "실제 앱 화면이 다른 창에 가려졌거나 전환 중입니다. 앱 화면을 확인하세요.";
export async function androidLock<T>(action: () => Promise<T>, target: {dir:string;role?:ActiveRole}): Promise<T> {
  const config = androidDeviceConfig(target.dir,target.role);
  const key = config.serial;
  const lane = deviceLanes.get(key) || {tail:Promise.resolve(),queued:0};
  deviceLanes.set(key,lane);
  const prior = lane.tail;
  let release!: () => void;
  lane.tail = new Promise<void>(resolve => { release = resolve; });
  lane.queued++;
  await prior;
  try {
    const current = androidDeviceConfig(target.dir,target.role);
    if (!sameTarget(config,current)) throw Error("Android 기기 연결이 바뀌었습니다. 같은 기기로 다시 요청하세요.");
    return await session.run({dir:target.dir,config:current}, action);
  } finally {
    if (--lane.queued === 0) deviceLanes.delete(key);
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
  const state = await androidStatus(dir, role);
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
  const app = sessionConfig(dir,role).apps[role];
  if (!app) throw Error("먼저 실제 앱 패키지를 연결하세요.");
  await launchAndroidApp(app.package, args=>adb(dir,args));
  return app;
}
export async function captureAndroid(dir: string, role?: ActiveRole) {
  if (role) await openApp(dir, role);
  const nodes = await hierarchy(dir);
  return { at: new Date().toISOString(), nodes };
}

const chatProfiles = {
  Cue: {
    markers: ["채팅", "음성 통화"], inputLabel: "", sendClass: "android.widget.ImageView", sendLabel: "",
    responseClass: "android.view.View",
  },
  Pickle: {
    markers: ["첨부 추가", "채팅"], inputLabel: "", sendClass: "android.view.View", sendLabel: "보내기",
    responseClass: "android.widget.TextView",
  },
  Vooy: {
    markers: ["추가 메뉴", "대화방 메뉴 열기"], inputLabel: "메시지 입력", sendClass: "android.widget.Button", sendLabel: "메시지 전송",
    responseClass: "android.widget.TextView",
  },
} as const;

export function recognizeAndroidChat(role: AndroidRole, nodes: AndroidNode[]): AndroidApp {
  const profile = chatProfiles[role];
  const app: AndroidApp = { package: androidApps[role], requiredMarkers: [...profile.markers], verifyComposerSend: true };
  const own = verifyAndroidChat(nodes, app);
  if (own.some(node => (node.editable || node.clickable) &&
      /^(?:sign in|log in|로그인(?:하기)?|비밀번호 입력|인증번호 입력)$/i.test(node.description || node.text)))
    throw Error("앱 로그인과 인증을 마친 뒤 실제 채팅을 열어 주세요.");
  const inputs = own.filter(node => node.editable);
  const input = inputs[0];
  if (inputs.length !== 1 || !input.enabled || input.text.trim() ||
      input.description !== profile.inputLabel || !androidBounds(input))
    throw Error("지원하는 채팅의 빈 메시지 입력칸을 확인하세요. 직접 연결할 수도 있습니다.");
  const messageView = own.some(node => {
    if (!androidBounds(node)) return false;
    if (role === "Pickle") return node.scrollable && node.className === "android.view.View";
    return node.className === "android.widget.ScrollView" && (role === "Cue" || node.description === "대화 내용");
  });
  if (!messageView) throw Error("대화 내용을 확인하지 못했습니다. 실제 채팅을 연 뒤 다시 확인하세요.");
  return {
    ...app,
    input: { className: input.className, resource: input.resource, description: profile.inputLabel },
    send: { className: profile.sendClass, resource: "", description: profile.sendLabel,
      ...(role === "Cue" ? { anchor: "input-bottom-right" as const } : {}) },
    response: { className: profile.responseClass, resource: "", description: "" },
  };
}

export async function setUpAndroidChat(dir: string, role: AndroidRole, inspect: boolean) {
  const expected = androidApps[role];
  const confirmApp = async () => {
    if (await currentAndroidPackage(dir) !== expected)
      throw Error("BlueStacks에 로그인한 뒤 연결할 " + role + " 채팅 화면을 열어 주세요.");
  };
  await confirmApp();
  const detected = recognizeAndroidChat(role, await hierarchy(dir));
  await confirmApp();
  const config = androidConfig(dir);
  const existing = config.apps[role];
  if (inspect) return { state: "verified" as const, package: expected };
  if (existing && existing.package !== detected.package)
    throw Error("기존 앱 패키지가 다릅니다. 직접 연결 설정에서 확인하세요.");
  if (existing?.input && existing.send && existing.response) return { state: "already-configured" as const, package: existing.package };
  config.apps[role] = { ...detected, ...(existing?.maxInputChars ? { maxInputChars: existing.maxInputChars } : {}) };
  writeTeamJson(dir, "android-bridge.json", config);
  return { state: "saved" as const, package: expected };
}
export async function screenshotAndroid(dir: string,timeoutMs=20000) {
  for(let attempt=0;attempt<2;attempt++){
    const image=(await adb(dir, ["exec-out", "screencap", "-p"], true,timeoutMs)).stdout as Buffer;
    if(completeScreenPng(image))return image;
  }
  throw Error("앱 화면 수신이 중단됐습니다. 다음 갱신에서 다시 확인합니다.");
}
export async function androidWindows(dir: string) {
  const result = await readWithAndroidReconnect(dir, () => adb(dir, ["shell","dumpsys","window","windows"], false, 2500));
  return String(result.stdout);
}
export async function androidScreenPointer(dir: string, from: [number, number], to?: [number, number]) {
  const action = to ? ["swipe", ...from.map(String), ...to.map(String), "230"] : ["tap", ...from.map(String)];
  await adb(dir, ["shell", "input", ...action], false, 2500);
}
export function verifyAndroidChat(nodes: AndroidNode[], app: AndroidApp) {
  const own = nodes.filter(n=>n.packageName===app.package);
  if (!own.length) throw Error(androidForegroundChanged);
  if (own.some(n=>n.password)) throw Error("로그인·인증 화면에서는 입력하지 않습니다. 앱의 채팅 화면을 여세요.");
  if (app.requiredMarkers?.some(marker=>!own.some(n=>n.text===marker || n.description===marker)))
    throw Error("연결할 때 확인한 채팅 화면이 아닙니다. 앱의 대화창을 다시 여세요.");
  return own;
}
function androidBounds(node: AndroidNode) {
  const match = /^\[(\d+),(\d+)\]\[(\d+),(\d+)\]$/.exec(node.bounds);
  if (!match) return;
  const [left, top, right, bottom] = match.slice(1).map(Number);
  if (right > left && bottom > top) return [left, top, right, bottom] as const;
}

export function verifyAndroidComposerSend(input: AndroidNode, send: AndroidNode) {
  const field = androidBounds(input), button = androidBounds(send);
  if (field && button && send.clickable) {
    const height = field[3] - field[1];
    const x = (button[0] + button[2]) / 2, y = (button[1] + button[3]) / 2;
    if (x >= field[2] - height && x <= field[2] + height * 2 &&
        y >= field[1] - height / 2 && y <= field[3] + height * 1.5) return;
  }
  throw Error("입력칸 옆의 전송 버튼을 확인하지 못했습니다. 앱에 준비된 초안을 확인하세요.");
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
export const isContextPart = (body: string) => body.startsWith("Context part ") || body.startsWith("참고 자료 ");
export function readableAndroidText(id:string, body:string) {
  return body + "\n\n연결 확인 번호\nrequest_id: " + id;
}
export async function sendAndroidMessage(
  dir: string,
  id: string,
  role: ActiveRole,
  body: string,
  origin?: AndroidJob["origin"],
  readable = false,
) {
  const prior = androidJobs(dir).find((j) => j.id === id);
  if (prior) {
    if (prior.role !== role || prior.body !== body)
      throw Error("이미 다른 요청에 사용한 식별자입니다.");
    return prior;
  }
  if (!contextMayUseAndroid(dir, origin?.runId,origin?.stepId)) throw new ContextSendDeferred();
  const config = sessionConfig(dir,role);
  const app = await openApp(dir, role);
  let before = await waitAndroidChat(()=>hierarchy(dir),app);
  let input = element(verifyAndroidChat(before,app), app.input);
  const artifact = supportsAndroidUnicode(config.runtime) ? androidInputArtifact() : undefined;
  const held=androidJobs(dir).find(job=>job.role===role&&job.state==="prepared"&&
    jobIsOnDevice(job,config)&&job.origin&&!contextMayUseAndroid(dir,job.origin.runId,job.origin.stepId||job.id)&&job.wireText===input.text);
  if(held && artifact){
    const list=androidJobs(dir),saved=list.find(job=>job.id===held.id)!;
    saved.draftParked=true;
    writeTeamJson(dir,"android-jobs.json",list);
    await pasteAndroidText(dir,artifact,app,"",undefined,args=>adb(dir,args),held.wireText);
    before=verifyAndroidChat(await hierarchy(dir),app);
    input=element(before,app.input);
  }
  const wireText = readable && artifact ? readableAndroidText(id,body) : androidWireText(id, body, !!artifact);
  const inputLimit = app.maxInputChars ?? (role === "Cue" ? 3000 : undefined);
  if (inputLimit && wireText.length > inputLimit) throw Error(`실제 앱의 ${inputLimit}자 입력 제한을 넘었습니다. 한국어 전달 인코딩을 포함한 길이입니다. 요청을 줄이거나 원문 입력 연결을 사용하세요.`);
  if (input.packageName !== app.package || before.some((n) => n.password))
    throw Error(
      "Android 앱의 로그인·인증을 직접 완료한 뒤 채팅 화면을 여세요.",
    );
  if (!input.editable || input.text.trim())
    throw Error(
      "비어 있는 실제 채팅 입력칸을 확인하세요. 기존 초안은 화면에서 확인할 수 있습니다.",
    );
  noteAndroidChat(dir,role,config,app,before);
  const job: AndroidJob = {
    id,
    role,
    body,
    wireText,
    ...(readable && artifact ? { wireFormat: "readable" as const } : {}),
    at: new Date().toISOString(),
    state: "sending",
    ...(origin ? { origin } : {}),
    device: { runtime: config.runtime ?? "app-player", serial: config.serial, package: app.package },
  };
  saveAndroidJob(dir,job);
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
    saveAndroidJob(dir,job);
    if (app.send) return submitAndroidMessage(dir,id);
  } catch (e) {
    job.state = "uncertain";
    job.detail = (e as Error).message;
  }
  saveAndroidJob(dir,job);
  return job;
}
function saveAndroidJob(dir:string,job:AndroidJob) {
  const jobs = androidJobs(dir), index = jobs.findIndex(row => row.id === job.id);
  if (index < 0) jobs.push(job);
  else jobs[index] = job;
  writeTeamJson(dir,"android-jobs.json",jobs);
}
function jobIsOnDevice(job:AndroidJob,config:AndroidConfig) {
  return job.device ? sameTarget(job.device,targetFor(config)) && job.device.package === config.apps[job.role]?.package :
    !config.devices?.[job.role];
}
export function verifyJobDevice(job: AndroidJob, config: AndroidConfig) {
  if (!jobIsOnDevice(job,config))
    throw Error("이 요청을 전송했던 Android 기기와 앱을 먼저 다시 연결하세요.");
}
export async function submitAndroidMessage(dir: string, id: string) {
  const jobs=androidJobs(dir), job=jobs.find(j=>j.id===id);
  if (!job) throw Error("앱에 준비한 요청을 선택하세요.");
  if (job.state!=="prepared") return job;
  if (!contextMayUseAndroid(dir, job.origin?.runId,job.origin?.stepId||job.id)) return job;
  verifyJobDevice(job,sessionConfig(dir,job.role));
  const app=await openApp(dir,job.role);
  try {
    let nodes=verifyAndroidChat(await hierarchy(dir),app);
    if(job.draftParked){
      const artifact=androidInputArtifact(),input=element(nodes,app.input);
      if(!artifact || (input.text && input.text!==job.wireText))throw Error("보관한 원문을 복원할 빈 입력칸을 확인하세요.");
      if(!input.text)await pasteAndroidText(dir,artifact,app,job.wireText,app.maxInputChars,args=>adb(dir,args));
      nodes=verifyAndroidChat(await hierarchy(dir),app);
      delete job.draftParked;
    }
    if (nodes.some(n => /Button$/.test(n.className) && ["붙여넣기", "전체 선택", "Paste", "Select all"].includes(n.text || n.description))) throw Error("텍스트 편집 메뉴가 열려 있습니다. 입력칸을 한 번 눌러 닫은 뒤 전송하세요.");
    const input = element(nodes, app.input);
    if (input.text !== job.wireText) throw Error("앱 초안이 변경됐습니다. 원문을 확인하세요.");
    const send=element(nodes,app.send);
    if (app.verifyComposerSend) verifyAndroidComposerSend(input, send);
    if (!contextMayUseAndroid(dir, job.origin?.runId,job.origin?.stepId||job.id)) return job;
    // Persist the ambiguous boundary before the irreversible send click.
    job.state="sending"; job.detail="실제 앱에서 전송 확인 중";
    saveAndroidJob(dir,job);
    await tap(dir,send);
    const after=verifyAndroidChat(await hierarchy(dir),app);
    if (element(after,app.input).text.trim()) throw Error("전송 버튼을 눌렀지만 입력칸이 비워지지 않았습니다.");
    if (!androidMessageVisible(after, app, job)) throw Error("입력칸은 비었지만 실제 대화의 전송 원문을 확인하지 못했습니다. 자동 재전송하지 않습니다.");
    job.state="submitted"; job.detail="실제 앱의 입력·전송 확인 · 서비스 답변 대기";
  } catch(error) {job.state="uncertain";job.detail=(error as Error).message;}
  saveAndroidJob(dir,job);
  return job;
}
export async function releaseOversizedDraft(dir:string, job:AndroidJob) {
  if (!job.origin || job.state!=="uncertain" || job.reply || !["Vooy","Pickle"].includes(job.role) || job.wireText.length<=8000) return false;
  const inputFailed = job.detail === "실제 앱에 원문을 입력했는지 확인하지 못했습니다. 앱 초안을 확인하세요.";
  if (!inputFailed && job.detail!=="채팅 요소를 현재 화면에서 하나로 확인하지 못했습니다.") return false;
  const config=sessionConfig(dir,job.role), art=androidInputArtifact();
  if(config.runtime!=="desktop" || !art)return false;
  verifyJobDevice(job,config);
  const app=await openApp(dir,job.role), nodes=await waitAndroidChat(()=>hierarchy(dir),app);
  const draft=element(nodes,app.input).text;
  if(nodes.some(n=>!n.editable && (n.text||n.description).includes(job.id)))return false;
  if(!draft)return inputFailed || job.splitDraftVerified===true;
  if(draft!==job.wireText || !app.send)return false;
  const buttons=nodes.filter(n=>n.className===app.send!.className && n.description===app.send!.description && (!app.send!.resource || n.resource===app.send!.resource));
  if(buttons.length!==1 || buttons[0].enabled)return false;
  // The bound conversation still contains our exact draft and its send control is disabled.
  // A retry after interruption may clear only this draft, through a native compare-and-set.
  const jobs=androidJobs(dir), active=jobs.find(j=>j.id===job.id);
  if(!active || active.state!==job.state || active.reply || active.wireText!==draft)return false;
  active.splitDraftVerified=true;
  writeTeamJson(dir,"android-jobs.json",jobs);
  await pasteAndroidText(dir,art,app,"",undefined,args=>adb(dir,args),draft);
  return element(verifyAndroidChat(await hierarchy(dir),app),app.input).text==="";
}
export function androidReplyInspectionBudget(role?: ActiveRole) {
  if (role === "Vooy") return 65_000;
  if (role === "Cue") return 20_000;
  return 15_000;
}

export type AndroidReplyInspection = {
  viewsRead: number;
  headerFound: boolean;
  nonceFound: boolean;
  endFound: boolean;
  pagesJoined: number;
  pagesWithoutOverlap: number;
  ambiguousOverlap: number;
  olderSwipes: number;
  newerSwipes: number;
};
export async function readAndroidReply(
  dir: string,
  id: string,
  interactivePoll = false,
  honorProjectPause = false,
  readAllowed?: () => boolean,
  inspection?: AndroidReplyInspection,
) {
  const jobs = androidJobs(dir),
    job = jobs.find((j) => j.id === id);
  if (!job) throw Error("요청을 선택하세요.");
  const mayRead = () => (!readAllowed || readAllowed()) &&
    (!honorProjectPause || contextMayUseAndroid(dir, job.origin?.runId, job.origin?.stepId||job.id));
  if (!mayRead()) throw new ContextSendDeferred();
  const config = sessionConfig(dir,job.role);
  verifyJobDevice(job,config);
  const app = await openApp(dir, job.role);
  if (!app.response) throw Error("실제 답변 요소를 먼저 지정하세요.");
  const nodes = await waitAndroidChat(() => guardedReplyHierarchy(dir, mayRead), app);
  noteAndroidChat(dir,job.role,config,app,nodes);
  const wires=jobs.map(item=>item.wireText);
  if (inspection) inspectAndroidReplyView(nodes,app,wires,job,inspection);
  const visible=extractAndroidReply(nodes,app,job,wires);
  const tail = hasPagedAndroidReply(nodes,app,job,wires);
  let reply=visible || (job.origin && (!isContextPart(job.body) || contextCompletionId(job)) && tail ? await readPagedAndroidPacket(dir,app,job,nodes,wires,mayRead,inspection) : undefined);
  const fast=interactivePoll || /개인 1:1 대화|Telegram 6인 팀 대화/.test(job.body);
  const now=Date.now(), age=now-Date.parse(job.at);
  // An old contest still uses the short search. Only its search frequency is reduced.
  const historyInterval=fast && (!interactivePoll || age<5*60_000) ? 20_000 : 120_000;
  if (!reply && mayRead() && job.origin && ["ai.manus.agents","com.pickle.client","com.vooy.mobile"].includes(app.package) &&
      age>(fast?5000:60000) && (inspection || (recentSearch.get(job.id)||0)<now)) {
    recentSearch.set(job.id,now+historyInterval);
    reply=await findRecentAndroidReply(dir,app,job,nodes,wires,mayRead,fast,inspection);
  }
  if (reply) {
    recentSearch.delete(job.id);
    job.reply = reply;
    job.replyAt = new Date().toISOString();
    job.state = "reply";
    job.detail = "실제 앱에서 같은 요청 ID의 답변 확인";
    const latest = androidJobs(dir), index = latest.findIndex(entry => entry.id === job.id);
    if (index < 0 || latest[index].role !== job.role) throw Error("원본 앱 요청을 다시 확인하세요.");
    if (latest[index].state === "reply" && latest[index].reply === reply) return latest[index];
    latest[index] = job;
    writeTeamJson(dir, "android-jobs.json", latest);
  }
  return job;
}
const recentSearch = new Map<string, number>();
function guardedReplyHierarchy(dir: string, mayRead: () => boolean) {
  if (!mayRead()) throw new ContextSendDeferred();
  return hierarchy(dir);
}
export function hasPagedAndroidReply(nodes:AndroidNode[],app:AndroidApp,job:AndroidJob,wires:string[]){
  const cue = app.package === "ai.manus.agents";
  const cueGroups = cue ? cuePacketGroups(nodes,wires) : [];
  const blocks=cue?cueGroups.flat():app.package==="com.pickle.client"?pickleReplyBlocks(nodes,wires):vooyReplyBlocks(nodes);
  const headers=blocks.join("\n").match(/AH-DONE [a-f\d-]+ (?:Cue|Pickle|Vooy)\b/g)||[];
  const expected=contextCompletionId(job)||job.origin?.stepId||job.id;
  // An old completed bubble must not trigger a long scan while the new reply is generating.
  if(headers.length&&!headers.some(header=>header.includes(expected))&&!blocks.some(block=>block.includes(job.id)))return false;
  return cue?cueGroups.some(group => cueEndVisible(group) || group.some(text => cueHeaderVisible(text,job)))
    :app.package==="com.pickle.client"?(()=>{const blocks=pickleReplyBlocks(nodes,wires);return cueEndVisible(blocks)||blocks.some(t=>t.startsWith(`AH-DONE ${contextCompletionId(job)||job.origin?.stepId||job.id} Pickle`));})()
    :app.package==="com.vooy.mobile"&&vooyReplyBlocks(nodes).some(t=>t.includes(job.id)||/(?:^|\n)AH-END\b/.test(t));
}
export function conversationScrollX(nodes:AndroidNode[],view:AndroidNode){
  const box=view.bounds.match(/^\[(\d+),(\d+)\]\[(\d+),(\d+)\]$/)?.slice(1).map(Number);
  if(!box)return;
  const byIndex=new Map(nodes.map(n=>[n.index,n]));
  const inside=(node:AndroidNode)=>{let p=node.parentIndex;for(let i=0;p!==undefined&&i<30;i++){if(p===view.index)return true;p=byIndex.get(p)?.parentIndex;}return false;};
  const messages=nodes.filter(n=>n.packageName===view.packageName&&n.className==="android.widget.TextView"&&!n.editable&&n.text.trim()&&inside(n))
    .map(n=>n.bounds.match(/^\[(\d+),(\d+)\]\[(\d+),(\d+)\]$/)?.slice(1).map(Number))
    .filter((b):b is number[]=>!!b&&b[2]>b[0]&&b[3]>box[1]&&b[1]<box[3]).sort((a,b)=>(b[2]-b[0])-(a[2]-a[0]));
  const message=messages[0];return Math.round(message?Math.max(box[0]+10,Math.min(box[2]-10,(message[0]+message[2])/2)):(box[0]+box[2])/2);
}
export function replyScrollX(nodes: AndroidNode[], view: AndroidNode, app: Pick<AndroidApp, "package">, bounds: number[]) {
  const useMessageColumn = app.package === "com.pickle.client" || (app.package === "com.vooy.mobile" && view.description === "대화 내용");
  return (useMessageColumn ? conversationScrollX(nodes, view) : undefined) ?? Math.round((bounds[0] + bounds[2]) / 2);
}

// A service can append its scheduled report below the reply to our project.
// Look only in the already-bound chat and accept the same authenticated packet as the live reader.
async function findRecentAndroidReply(dir:string,app:AndroidApp,job:AndroidJob,initial:AndroidNode[],wires:string[],mayRead:()=>boolean,fast=false,inspection?:AndroidReplyInspection) {
  const oldVooyRequest = fast && app.package === "com.vooy.mobile" && Date.now() - Date.parse(job.at) > 60000;
  const deadline=fast?Date.now()+(oldVooyRequest ? 55_000 : 15_000):Infinity;
  let nodes=initial, moved=0;
  const bounds=(n:AndroidNode)=>n.bounds.match(/^\[(\d+),(\d+)\]\[(\d+),(\d+)\]$/)?.slice(1).map(Number);
  const signature=()=>nodes.filter(n=>n.packageName===app.package && !n.editable).map(n=>n.text||n.description).filter(Boolean).join("\n");
  const scroll=async(newer:boolean, seekLatest=false)=>{
    if (!mayRead()) return false;
    const own=verifyAndroidChat(nodes,app), input=element(own,app.input), field=bounds(input);
    const view=own.find(n=>n.scrollable && n.className==="android.widget.ScrollView") ||
      own.find(n=>n.scrollable) || own.find(n=>n.className==="android.widget.ScrollView") || own[0];
    const area=bounds(view);
    if(!area || !field)return false;
    const bottom=Math.min(area[3],field[1])-40, top=Math.max(area[1]+135,bottom-(seekLatest?950:440));
    if(bottom-top<90)return false;
    const x=replyScrollX(own,view,app,area), before=signature();
    if(await currentAndroidPackage(dir)!==app.package || !mayRead())return false;
    await adb(dir,["shell","input","swipe",String(x),String(newer?bottom:top),String(x),String(newer?top:bottom),seekLatest?"90":"360"]);
    if (inspection) inspection[newer ? "newerSwipes" : "olderSwipes"]++;
    nodes=verifyAndroidChat(await guardedReplyHierarchy(dir,mayRead),app);
    if (inspection) inspectAndroidReplyView(nodes,app,wires,job,inspection);
    return before!==signature();
  };
  const current=async()=>{
    const direct=extractAndroidReply(nodes,app,job,wires);
    if(direct)return direct;
    if(mayRead() && hasPagedAndroidReply(nodes,app,job,wires))
      return readPagedAndroidPacket(dir,app,job,nodes,wires,mayRead,inspection);
  };
  try {
    // Android may expose identical text throughout a many-screen outgoing bubble.
    // Two physically distinct flings can be needed before any new text appears.
    let unchanged=0;
    // For an older Vooy request, begin in the current viewport and spend the
    // inspection budget on earlier messages. Opening its chat already shows the latest messages.
    for(let page=0;page<(oldVooyRequest?0:fast?2:7)&&Date.now()<deadline&&mayRead();page++) {
      const found=await current();
      if(found)return found;
      unchanged=await scroll(true,true)?0:unchanged+1;
      if(unchanged>=3)break;
    }
    const olderPages = oldVooyRequest ? 5 : fast ? (Date.now() - Date.parse(job.at) > 60_000 ? 3 : 0) : 14;
    for(let page=0;page<olderPages&&Date.now()<deadline&&mayRead();page++) {
      const found=await current();
      if(found)return found;
      moved++;
      if(!await scroll(false))break;
    }
    return await current();
  } finally {
    // A navigation change during restoration cannot invalidate an observed receipt.
    try {
      for(let i=0;i<Math.min(moved+2,fast?2:9)&&mayRead();i++)if(!await scroll(true,true) && i>=2)break;
    } catch { /* Restoring the viewport is best effort. */ }
  }
}
export function observeAndroidReplies(dir: string, role: ActiveRole, nodes: AndroidNode[], observed?: AndroidTarget) {
  const config = androidDeviceConfig(dir,role), app = config.apps[role];
  if (observed && !sameTarget(observed,targetFor(config))) return;
  if (!app?.response) return;
  verifyAndroidChat(nodes, app);
  if (observed) noteAndroidChat(dir,role,config,app,nodes);
  const jobs = androidJobs(dir);
  const wires = jobs.map(job => job.wireText);
  let changed = false;
  for (const job of jobs.filter(j => j.role === role && j.state !== "prepared" && j.state !== "sending")) {
    if (!jobIsOnDevice(job,config)) continue;
    if(job.origin && job.state==="reply" && job.reply && (/^AH-DONE [a-f0-9-]+ \w+\n[\s\S]*\nAH-END\s*$/.test(job.reply) || contextAcknowledged(job.reply,job.id)))continue;
    const reply = extractAndroidReply(nodes, app, job,wires);
    if (!reply || reply === job.reply) continue;
    job.reply = reply; job.replyAt = new Date().toISOString(); job.state = "reply";
    job.detail = "실제 앱에서 같은 요청 ID의 답변 자동 수신";
    changed = true;
  }
  if (changed) writeTeamJson(dir, "android-jobs.json", jobs);
}
function contextCompletionId(job:AndroidJob) {
  const root=job.origin?.stepId;
  return job.wireFormat==="readable" && isContextPart(job.body||"") && root && /^[a-f\d-]{36}$/i.test(root) &&
    job.body.includes(`최종 회신은 첫 줄 AH-DONE ${root} ${job.role},`) ? root : undefined;
}
export function contextAcknowledged(body:string,id:string){
  const lines=body.trim().split(/\r?\n/).map(line=>line.trim()).filter(Boolean);
  const acknowledgements=lines.filter(line=>line.startsWith("AH-CONTEXT-OK"));
  if(acknowledgements.length!==1 || /(?:^|\n)AH-DONE\b/.test(body))return false;
  const nonces=lines.filter(line=>line.startsWith("request_id:"));
  if(nonces.some(line=>line!==`request_id: ${id}`))return false;
  if(acknowledgements[0]===`AH-CONTEXT-OK ${id}`)return true;
  // Cue can put the bare nonce on the next line. Accept only that exact
  // two-line receipt, so quoted instructions or another request cannot match.
  if(lines.length===2 && lines[0]==="AH-CONTEXT-OK" && lines[1]===id)return true;
  return acknowledgements[0]==="AH-CONTEXT-OK" && nonces.length===1 && nonces[0]===`request_id: ${id}`;
}
export function extractAndroidReply(nodes: AndroidNode[], app: AndroidApp, job: AndroidJob, outgoingWires: string[] = [job.wireText]): string | undefined {
  if (!app.response) return;
  const root=contextCompletionId(job);
  if(root){
    const completed=extractAndroidReply(nodes,app,{...job,id:root,body:"",wireText:""},outgoingWires);
    if(completed?.startsWith(`AH-DONE ${root} ${job.role}\n`) && new RegExp("\\brequest_id\\s*:?\\s*"+root+"\\b","i").test(completed))return completed;
  }
  // Later outgoing messages quote earlier request IDs. A clipped outgoing bubble
  // must never replace the earlier agent's real receipt.
  nodes=nodes.filter(node=>{
    const value=(node.text||node.description).trim();
    return value.length<=40 || !value.includes(job.id) || !outgoingWires.some(wire=>wire?.includes(value) || wire?.includes(value.replace(/\\\\/g,"\\")));
  });
  if(job.origin && isContextPart(job.body || "") && ["com.pickle.client","com.vooy.mobile"].includes(app.package)) {
    const ack="AH-CONTEXT-OK "+job.id;
    const texts=app.package==="com.vooy.mobile" ? vooyReplyBlocks(nodes) : nodes.filter(n=>n.packageName===app.package && n.className===app.response!.className && !n.editable).map(n=>n.text.trim());
    if(texts.some(t=>t.replace(/,\s*\d{1,2}:\d{2}\s*[AP]M$/i,"")===ack)) return ack;
  }
  if(app.package === "com.pickle.client") {
    if(job.origin){const packet=picklePagedPacket(pickleReplyBlocks(nodes,outgoingWires),job);if(packet)return packet;}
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
  if (app.package === "ai.manus.agents" && job.origin) {
    if(isContextPart(job.body)){
      const ack=cueReplyGroups(nodes,outgoingWires).map(group=>group.join("\n")).find(body=>contextAcknowledged(body,job.id));
      if(ack)return ack;
      // Flutter sometimes exposes both acknowledgement lines in one text node.
      const byIndex = new Map(nodes.map(node => [node.index, node]));
      for (const node of nodes) {
        if (node.packageName !== app.package || node.editable) continue;
        const body = (node.text || node.description).trim();
        if (!contextAcknowledged(body,job.id) || outgoingWires.some(wire=>wire.includes(body))) continue;
        let parent = node.parentIndex;
        while (parent !== undefined) {
          const ancestor = byIndex.get(parent);
          if (!ancestor || ancestor.packageName !== app.package) break;
          if (ancestor.className === "android.widget.ScrollView") return body;
          parent = ancestor.parentIndex;
        }
      }
    }
    // A concise reply can carry the exact request ID in its AH-DONE header.
    // A separate transport nonce remains mandatory after a recovery changes the job ID.
    if(job.wireFormat==="readable" && job.origin.stepId===job.id && /^[a-f\d-]{36}$/i.test(job.id)){
      const packet = cueReplyGroups(nodes,outgoingWires).map(group => {
        const lines = group.join("\n").split(/\r?\n/);
        const first = lines.findIndex(line => cueMatchesHeader(line, job.id));
        const body = lines.slice(first + 1, -1);
        return first >= 0 && body.some(line => line.trim()) && lines.at(-1)?.trim() === "AH-END" &&
          !body.some(line => /^\s*(?:AH-DONE\b|AH-END\s*$)/.test(line)) ? lines.slice(first).join("\n") : undefined;
      }).find((text): text is string => !!text);
      if(packet)return packet;
    }
    // Flutter renders a single incoming message as several accessible siblings.
    for (const nonce of nodes.filter(n => n.packageName === app.package && n.parentIndex !== undefined && !n.editable && (n.text || n.description).trim() === "request_id: " + job.id)) {
      const siblings = nodes.filter(n => n.parentIndex === nonce.parentIndex && n.packageName === app.package && !n.editable).map(n => (n.text || n.description).trim()).filter(Boolean);
      if (siblings.some(t => t.includes("Agent Hub owner request") || t.length > 40 && outgoingWires.some(wire => wire.includes(t)))) continue;
      const lines = siblings.join("\n");
      const packet = lines.match(/(?:^|\n)(AH-DONE [a-f\d-]+ Cue\n[\s\S]*?\nAH-END)(?:\n|$)/);
      if (packet && packet[1].includes("request_id: "+job.id)) return packet[1];
      const assignments = siblings.filter(t => /^\[TO:[A-Za-z]+\]/.test(t)).join("\n");
      if (assignments && /업무 배정/.test(job.body)) return assignments + "\nrequest_id: " + job.id;
    }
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
    if(isContextPart(job.body))return matches.find(text=>text===`AH-CONTEXT-OK ${job.id}`);
    return matches.find(text=>new RegExp(`^AH-DONE [a-f0-9-]+ ${job.role}\\b`).test(text) && /(?:^|\n)AH-END\s*$/.test(text) && text.includes("request_id: "+job.id))
      || matches.find(text=>/AUTOSS-ASK\s*\|/.test(text));
  }
  return matches.length ? [...new Set(matches)].join("\n") : undefined;
}

// Vooy virtualizes long replies into several accessible message bubbles. A viewport
// can contain only the end, so a project receipt must join overlapping real pages.
export function vooyReplyBlocks(nodes: AndroidNode[]) {
  const byIndex = new Map(nodes.map(node => [node.index, node]));
  const reactionChip = (node: AndroidNode) => {
    if (!/^톱니바퀴 \d+명$/.test(node.description)) return false;
    const bounds = node.bounds.match(/^\[(\d+),(\d+)\]\[(\d+),(\d+)\]$/)?.slice(1).map(Number);
    return !!bounds && bounds[2] - bounds[0] <= 100 && bounds[3] - bounds[1] <= 48;
  };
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
  const top=(n:AndroidNode)=>Number(n.bounds.match(/^\[\d+,(\d+)\]/)?.[1]);
  const tableCell=(n:AndroidNode)=>{if(n.className!=="android.widget.TextView"||!n.text)return false;let p=n.parentIndex;for(let i=0;p!==undefined&&i<30;i++){const parent=byIndex.get(p);if(!parent)return false;if(parent.className==="android.widget.HorizontalScrollView")return true;p=parent.parentIndex;}return false;};
  const left=(n:AndroidNode)=>Number(n.bounds.match(/^\[(\d+),/)?.[1]||0);
  return nodes.filter(n=>n.packageName==="com.vooy.mobile" && ((n.className==="android.widget.Button" && n.description)||tableCell(n)) && inConversation(n) && !reactionChip(n))
    // The virtual list can append an older acknowledgement at the end of its tree.
    // Order the actual bubbles by the positions displayed in the conversation.
    .sort((a,b)=>top(a)-top(b) || left(a)-left(b) || a.index-b.index)
    // Flutter appends its timestamp to the object-replacement marker only while
    // the timestamp is visible. The same bubble must compare equally on both pages.
    .map(n=>(n.description||n.text).trim().replace(/\uFFFC(?:,\s*\d{1,2}:\d{2}\s*[AP]M)?$/i, "").trimEnd())
    .filter(text=>text && !text.includes("Agent Hub owner request") && !text.includes("Owner request from Cue team") && !text.startsWith("AUTOSS Hub가 Vooy에게 전달하는 요청입니다."));
}
export function mergeAndroidReplyPages(older: string[], newer: string[]) {
  if (!older.length || !newer.length) return undefined;
  for (let count=Math.min(older.length,newer.length); count>0; count--)
    if (older.slice(-count).every((value,index)=>value===newer[index])) return [...older.slice(0,-count),...newer];
}
export function mergePickleReplyPages(older:string[],newer:string[]){
  // Pickle omits partially clipped labels while keeping surrounding paragraphs.
  // Require two unique, substantial shared paragraphs in the same order. A gap
  // can be filled only when one observed sequence contains the other unchanged.
  const anchors=older.map((text,i)=>({text,i,j:newer.indexOf(text)})).filter(a=>a.text.length>=50&&a.j>=0&&older.indexOf(a.text)===older.lastIndexOf(a.text)&&newer.indexOf(a.text)===newer.lastIndexOf(a.text));
  if(anchors.some((a,i)=>i>0&&a.j<=anchors[i-1].j))return;
  const direct=mergeAndroidReplyPages(older,newer);if(direct)return direct;
  if(anchors.length<2)return;
  const subsequence=(a:string[],b:string[])=>{let i=0;for(const value of b)if(value===a[i])i++;return i===a.length;};
  const combine=(a:string[],b:string[])=>subsequence(a,b)?b:subsequence(b,a)?a:undefined;
  let left=0,right=0;const joined:string[]=[];
  for(const anchor of anchors){const gap=combine(older.slice(left,anchor.i),newer.slice(right,anchor.j));if(!gap)return;joined.push(...gap,anchor.text);left=anchor.i+1;right=anchor.j+1;}
  const tail=combine(older.slice(left),newer.slice(right));if(tail)return [...joined,...tail];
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
function cueConversationRows(nodes: AndroidNode[], wires: string[]) {
  const own = nodes.filter(node => node.packageName === "ai.manus.agents");
  const views = new Map(own.filter(node => node.className === "android.widget.ScrollView").map(node => [node.index,node]));
  const childrenByParent = new Map<number, AndroidNode[]>();
  for (const node of own) {
    if (node.parentIndex === undefined) continue;
    const siblings = childrenByParent.get(node.parentIndex) ?? [];
    siblings.push(node);
    childrenByParent.set(node.parentIndex, siblings);
  }
  const visibleText = (node: AndroidNode): AndroidNode[] => {
    if (node.editable) return [];
    if ((node.text || node.description).trim()) return [node];
    // Cue wraps reply rows that contain inline Notion links in another View.
    return node.className === "android.view.View" ? (childrenByParent.get(node.index) ?? []).flatMap(visibleText) : [];
  };
  const bounds = (node: AndroidNode) => node.bounds.match(/^\[(\d+),(\d+)\]\[(\d+),(\d+)\]$/)?.slice(1).map(Number);
  return own.flatMap(row => {
    const view = row.parentIndex === undefined ? undefined : views.get(row.parentIndex);
    if (!view) return [];
    const children = (childrenByParent.get(row.index) ?? []).flatMap(visibleText);
    const textNodes = children.length ? children : row.editable ? [] : [row];
    const texts = textNodes.map(node => (node.text || node.description).trim()).filter(Boolean);
    const quoted = texts.some(text => text.includes("Agent Hub owner request") ||
      text.includes("AUTOSS Hub가 Cue에게 전달하는 요청입니다.") || wires.some(wire => wire === text || (text.length > 80 && wire?.includes(text))));
    const viewBox = bounds(view);
    const boxes = textNodes.map(bounds).filter((box): box is number[] => Boolean(box));
    const margin = viewBox ? (viewBox[2] - viewBox[0]) * 0.05 : 0;
    // Only join rows whose displayed text is on the assistant's side of this chat.
    const left = !!viewBox && boxes.length === textNodes.length && boxes.length > 0 &&
      Math.min(...boxes.map(box => box[0])) <= viewBox[0] + margin &&
      Math.max(...boxes.map(box => box[2])) < viewBox[2] - margin;
    return [{view:view.index,texts,quoted,left}];
  });
}
export function cueReplyGroups(nodes: AndroidNode[], wires: string[]) {
  return cueConversationRows(nodes,wires).filter(row => !row.quoted && row.texts.length).map(row => row.texts);
}
const cueEndVisible=(group:string[])=>/(?:^|\n)AH-END\s*$/.test(group.join("\n"));
export function cuePacketGroups(nodes: AndroidNode[], wires: string[]) {
  const groups: string[][] = [];
  let connected: { view: number; texts: string[] } | undefined;
  for (const row of cueConversationRows(nodes,wires)) {
    if (row.quoted || !row.texts.length) { connected = undefined; continue; }
    if (!row.left) { groups.push(row.texts); connected = undefined; continue; }
    if (connected?.view === row.view && !row.texts.some(text => /(?:^|\n)AH-DONE\b/.test(text))) {
      connected.texts.push(...row.texts);
    } else {
      connected = {view:row.view,texts:[...row.texts]};
      groups.push(connected.texts);
    }
    if (cueEndVisible(connected.texts)) connected = undefined;
  }
  return groups;
}
export function pickleReplyGroups(nodes:AndroidNode[],wires:string[]) {
  const text=nodes.filter(n=>n.packageName==="com.pickle.client" && n.className==="android.widget.TextView" && n.parentIndex!==undefined && !n.editable && n.text.trim());
  return [...new Set(text.map(n=>n.parentIndex))].map(parent=>text.filter(n=>n.parentIndex===parent).map(n=>n.text.trim()))
    .filter(group=>!group.some(t=>t.includes("Agent Hub owner request") || (t.length>80 && wires.some(w=>w?.includes(t)))));
}
export function pickleReplyBlocks(nodes:AndroidNode[],wires:string[]) {
  const byIndex=new Map(nodes.map(n=>[n.index,n]));
  const withinChat=(node:AndroidNode)=>{
    let p=node.parentIndex;
    for(let depth=0;p!==undefined&&depth<30;depth++){
      const parent=byIndex.get(p);if(!parent)return false;
      if(parent.packageName==="com.pickle.client"&&parent.scrollable)return true;
      p=parent.parentIndex;
    }
    return false;
  };
  const top=(n:AndroidNode)=>Number(n.bounds.match(/^\[\d+,(\d+)\]/)?.[1]||0);
  return nodes.filter(n=>n.packageName==="com.pickle.client"&&n.className==="android.widget.TextView"&&!n.editable&&n.text.trim()&&withinChat(n))
    .sort((a,b)=>top(a)-top(b)||a.index-b.index).map(n=>n.text.trim())
    .filter(text=>!text.includes("Agent Hub owner request")&&!text.includes("Owner request from Cue team")&&!text.includes("AUTOSS Hub가 Pickle에게 전달하는 요청입니다.")&&!wires.some(w=>w?.trim()===text));
}
export function picklePagedPacket(group:string[],job:AndroidJob){
  const raw=group.join("\n");
  const root=[...(job.body||"").matchAll(/최종 회신은 첫 줄 AH-DONE ([a-f\d-]{36}) Pickle/g)].at(-1)?.[1] || job.id;
  const packet=new RegExp("(?:^|\\n)(AH-DONE "+root+" Pickle\\n[\\s\\S]*?\\nAH-END)(?=\\n|$)").exec(raw)?.[1];
  if(packet && new RegExp("\\brequest_id\\s*:?\\s*"+(contextCompletionId(job)||job.id)+"\\b","i").test(packet) && !packet.includes("Agent Hub owner request"))return packet;
}
const cuePacketTail=(group:string[],job:AndroidJob)=>group.some(t=>t.includes("request_id: "+(contextCompletionId(job)||job.id))) && cueEndVisible(group);
function cuePacketRoot(job: AndroidJob) {
  return [...(job.body || "").matchAll(/최종 회신은 첫 줄 AH-DONE ([a-f\d-]{36}) Cue/g)].at(-1)?.[1] || job.id;
}
function cueMatchesHeader(line: string, id: string) {
  return line === `AH-DONE ${id} Cue` || Boolean(cueBallotOnHeader(line, id));
}
function cueHeaderVisible(text: string, job: AndroidJob) {
  return text.split(/\r?\n/).some(line => cueMatchesHeader(line, cuePacketRoot(job)));
}
const cueNonceLine = (line: string) => line.trim().replace(/^\[(request_id\s*:[^\]]+)\]$/i,"$1");
export function cuePagedPacket(group:string[],job:AndroidJob){
  if(!cuePacketTail(group,job))return;
  const lines = group.join("\n").trimEnd().split(/\r?\n/);
  const start = lines.findIndex(line => cueMatchesHeader(line, cuePacketRoot(job)));
  if (start < 0) return;
  const body = lines.slice(start + 1,-1);
  const ids = body.map(cueNonceLine).filter(line => /^request_id\s*:/i.test(line));
  if (ids.length !== 1 || ids[0] !== "request_id: " + (contextCompletionId(job)||job.id) ||
      body.some(line => /^\s*(?:AH-DONE\b|AH-END\s*$)/.test(line) || line.includes("Agent Hub owner request"))) return;
  return lines.slice(start).join("\n");
}
export function mergeCueReplyPages(older: string[], newer: string[]) {
  const byBubble = mergeAndroidReplyPages(older,newer);
  if (byBubble) return byBubble;
  // Cue may split an unchanged paragraph into separate accessibility nodes after scrolling.
  const first = older.join("\n").split(/\r?\n/), second = newer.join("\n").split(/\r?\n/);
  const merged = mergeAndroidReplyPages(first,second);
  if (!merged) return;
  const shared = first.slice(-(first.length + second.length - merged.length));
  if (shared.some(line => line.trim().length >= 72 && first.indexOf(line) === first.lastIndexOf(line) &&
      second.indexOf(line) === second.lastIndexOf(line))) return merged;
}

function inspectAndroidReplyView(nodes: AndroidNode[], app: AndroidApp, wires: string[], job: AndroidJob, inspection: AndroidReplyInspection) {
  const cue = app.package === "ai.manus.agents";
  const groups = cue ? cuePacketGroups(nodes,wires) : [vooyReplyBlocks(nodes)];
  const root = cue ? cuePacketRoot(job) : contextCompletionId(job) || job.origin?.stepId || job.id;
  const lines = groups.flatMap(group => group.join("\n").split(/\r?\n/));
  inspection.viewsRead++;
  inspection.headerFound ||= lines.includes(`AH-DONE ${root} ${job.role}`);
  inspection.nonceFound ||= lines.some(line => cueNonceLine(line) === "request_id: " + (contextCompletionId(job)||job.id));
  inspection.endFound ||= groups.some(cueEndVisible);
}
async function readPagedAndroidPacket(dir: string, app: AndroidApp, job: AndroidJob, initial: AndroidNode[],wires:string[],mayRead:()=>boolean,inspection?:AndroidReplyInspection) {
  const cue=app.package==="ai.manus.agents",pickle=app.package==="com.pickle.client";
  const groupsFor=(screen: AndroidNode[])=>cue?cuePacketGroups(screen,wires):pickle?[pickleReplyBlocks(screen,wires)]:[vooyReplyBlocks(screen)];
  const groups=groupsFor(initial);
  const header = (text: string) => cue ? cueHeaderVisible(text,job) :
    new RegExp("^AH-DONE [a-f\\d-]+ "+(pickle?"Pickle":"Vooy")+"\\b").test(text) && text.includes(contextCompletionId(job)||job.origin?.stepId||job.id);
  const cueHead = cue ? groups.find(group => group.some(header)) : undefined;
  let nodes = initial, moved = 0;
  let blocks = cue || pickle ? (cueHead || groups.find(group=>cuePacketTail(group,job)) ||
    groups.findLast(cueEndVisible) || (pickle && groups.find(group=>group.some(header))) || []) : groups[0];
  const fromHeader=(page:string[])=>{const pos=page.findIndex(header);return pos<0?page:page.slice(pos);};
  const forward = cue ? Boolean(cueHead && !cueEndVisible(cueHead)) : blocks.some(header);
  if(forward)blocks=fromHeader(blocks);
  const packetFrom=(parts:string[])=>cue?cuePagedPacket(parts,job):pickle?picklePagedPacket(parts,job):vooyPacket(parts,job);
  const swipe=async(down:boolean)=>{
    if (!mayRead()) return false;
    const own=verifyAndroidChat(nodes,app), views=own.filter(n=>pickle ? n.scrollable : n.className==="android.widget.ScrollView" && (cue || n.description==="대화 내용"));
    if(views.length!==1)return false;
    const box=views[0].bounds.match(/^\[(\d+),(\d+)\]\[(\d+),(\d+)\]$/)?.slice(1).map(Number);
    if(!box)return false;
    const input=element(own,app.input), inputTop=Number(input.bounds.match(/^\[\d+,(\d+)\]/)?.[1]);
    const bottom=Math.min(box[3],inputTop)-40, top=Math.max(box[1]+160,bottom-280), x=replyScrollX(own,views[0],app,box);
    if(!Number.isFinite(bottom)||bottom-top<80)return false;
    if(await currentAndroidPackage(dir)!==app.package || !mayRead())return false;
    await adb(dir,["shell","input","swipe",String(x),String(down?bottom:top),String(x),String(down?top:bottom),"450"]);
    if (inspection) inspection[down ? "newerSwipes" : "olderSwipes"]++;
    nodes=await waitAndroidChat(()=>guardedReplyHierarchy(dir,mayRead),app);
    return true;
  };
  try {
    let unchanged = 0;
    for(let page=0;page<18 && mayRead();page++) {
      const packet=packetFrom(blocks) || extractAndroidReply(nodes,app,job,wires);
      if(packet)return packet;
      if(!await swipe(forward))break;
      moved++;
      const pages=groupsFor(nodes);
      if (inspection) inspectAndroidReplyView(nodes,app,wires,job,inspection);
      const merge=cue?mergeCueReplyPages:mergePickleReplyPages;
      const matches=pages.map(page=>forward ? merge(blocks,fromHeader(page)) : merge(page,blocks)).filter((m):m is string[]=>!!m);
      if(matches.length!==1){
        if(inspection){
          if(matches.length) inspection.ambiguousOverlap++;
          else inspection.pagesWithoutOverlap++;
        }
        break;
      }
      if (inspection) inspection.pagesJoined++;
      const merged=matches[0];
      if(merged.length===blocks.length && merged.every((value,index)=>value===blocks[index])){
        if (++unchanged >= 3) break;
        continue;
      }
      unchanged = 0;
      blocks=merged;
    }
    return packetFrom(blocks);
  } finally {
    // Explicit project collection restores the conversation's latest viewport.
    // Restoring a viewport is best effort. A manual app switch must neither
    // receive our gestures nor discard a packet already read in its own chat.
    try{if(!forward)for(let step=0;step<moved&&mayRead();step++)if(!await swipe(true))break;}catch{}
  }
}
export function androidMessageVisible(nodes: AndroidNode[], app: AndroidApp, job: AndroidJob) {
  return !!extractAndroidReply(nodes, app, job) || nodes.some(n => {
    const value = (n.text || n.description).trim();
    return n.packageName === app.package && !n.editable && value.length > job.id.length + 20 && value.includes(job.id) && (value.includes(job.wireText) || job.wireText.includes(value));
  });
}
